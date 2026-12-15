/**
 * Cloudflare Worker — Réception de morceaux WebM et rangement par session dans Google Drive
 */

export default {
  async fetch(request, env) {
    const reqId = crypto.randomUUID().slice(0, 8);
    const origin = request.headers.get("Origin") || "";

    const rawAllowed = env.ALLOWED_ORIGINS || env.ALLOWED_ORIGIN || "";
    const allowedOrigins = rawAllowed
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);

    const isOriginAllowed = origin && allowedOrigins.includes(origin);

    const corsHeaders = {
      ...(isOriginAllowed ? { "Access-Control-Allow-Origin": origin } : {}),
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      ...(isOriginAllowed ? { Vary: "Origin" } : {}),
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405, headers: corsHeaders });
    }

    let stage = "parse_formData";
    let sessionId = "unknown";
    let chunkIndex = -1;

    try {
      const formData = await request.formData();
      const file = formData.get("file");
      sessionId = String(formData.get("sessionId") || "default-session").trim();

      const rawIndex = Number(formData.get("chunkIndex"));
      chunkIndex = Number.isInteger(rawIndex) && rawIndex >= 0 ? rawIndex : 0;

      const paddedIndex = String(chunkIndex).padStart(4, "0");
      const rawPartFilename = String(formData.get("partFilename") || "").trim();
      const chunkName = sanitizeFilename(rawPartFilename || `part-${paddedIndex}.webm`);

      if (!file || typeof file === "string") {
        console.warn(`[${reqId}] session=${sessionId} chunk=${chunkIndex} invalid_file`);
        return Response.json(
          { ok: false, reqId, stage: "validate_file", error: "Missing or invalid file chunk" },
          { status: 400, headers: corsHeaders }
        );
      }

      const sizeBytes = file.size;
      console.log(
        `[${reqId}] START session=${sessionId} chunk=${chunkIndex} name=${chunkName} bytes=${sizeBytes}`
      );

      stage = "google_oauth";
      const accessToken = await getGoogleAccessToken(env);
      console.log(`[${reqId}] session=${sessionId} chunk=${chunkIndex} oauth_ok`);

      stage = "drive_folder";
      const testerName = String(formData.get("testerName") || "testeur").trim();
      const timestamp = String(formData.get("timestamp") || "").trim();
      const baseFilenameRaw = String(formData.get("filename") || "").trim();
      const folderName = buildSessionFolderName(testerName, timestamp, sessionId, baseFilenameRaw);
      const sessionFolderId = await getOrCreateSessionFolder(
        accessToken,
        env.DRIVE_FOLDER_ID,
        sessionId,
        folderName
      );
      console.log(
        `[${reqId}] session=${sessionId} chunk=${chunkIndex} folder_ok folderId=${sessionFolderId}`
      );

      stage = "drive_upload";
      const existing = await findExistingChunk(accessToken, sessionFolderId, chunkName);
      if (existing) {
        console.log(
          `[${reqId}] DEDUP session=${sessionId} chunk=${chunkIndex} name=${chunkName} existingId=${existing.id}`
        );
        return Response.json(
          {
            ok: true,
            deduplicated: true,
            reqId,
            sessionId,
            sessionFolderId,
            chunkIndex,
            fileId: existing.id,
            name: existing.name,
          },
          { headers: corsHeaders }
        );
      }

      const uploadedFile = await uploadChunkToDrive(
        accessToken,
        sessionFolderId,
        chunkName,
        file
      );
      console.log(
        `[${reqId}] DONE session=${sessionId} chunk=${chunkIndex} fileId=${uploadedFile.id}`
      );

      return Response.json(
        {
          ok: true,
          reqId,
          sessionId,
          sessionFolderId,
          chunkIndex,
          fileId: uploadedFile.id,
          name: uploadedFile.name,
        },
        { headers: corsHeaders }
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[${reqId}] FAIL stage=${stage} session=${sessionId} chunk=${chunkIndex} error=${message}`
      );

      return Response.json(
        {
          ok: false,
          reqId,
          stage,
          sessionId,
          chunkIndex,
          error: message,
        },
        { status: 500, headers: corsHeaders }
      );
    }
  },
};

function sanitizeSegment(input) {
  return (
    String(input || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "") || "session"
  );
}

function sanitizeFilename(input) {
  const cleaned = String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  return cleaned || "part-0000.webm";
}

function escapeDriveQueryValue(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function buildSessionFolderName(testerName, timestamp, sessionId, baseFilenameRaw) {
  if (testerName && timestamp) {
    return `${sanitizeSegment(testerName)}_${sanitizeSegment(timestamp)}`;
  }
  if (baseFilenameRaw) {
    return sanitizeSegment(baseFilenameRaw.replace(/\.webm$/i, ""));
  }
  return `session_${sanitizeSegment(sessionId)}`;
}

async function getGoogleAccessToken(env) {
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });

  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(`Google OAuth error: ${JSON.stringify(tokenData)}`);
  }
  return tokenData.access_token;
}

async function getOrCreateSessionFolder(accessToken, parentFolderId, sessionId, folderName) {
  if (!parentFolderId) {
    throw new Error("Missing DRIVE_FOLDER_ID environment variable");
  }

  const safeSessionId = escapeDriveQueryValue(sessionId);
  const safeParentId = escapeDriveQueryValue(parentFolderId);
  const query = encodeURIComponent(
    `mimeType = 'application/vnd.google-apps.folder' and '${safeParentId}' in parents and trashed = false and appProperties has { key='sessionId' and value='${safeSessionId}' }`
  );

  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&spaces=drive&fields=files(id,name)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  const searchData = await searchRes.json();
  if (!searchRes.ok) {
    throw new Error(`Drive folder search error: ${JSON.stringify(searchData)}`);
  }

  if (Array.isArray(searchData.files) && searchData.files.length > 0) {
    return searchData.files[0].id;
  }

  const createRes = await fetch("https://www.googleapis.com/drive/v3/files?fields=id,name", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentFolderId],
      appProperties: {
        sessionId: sessionId,
      },
    }),
  });

  const createData = await createRes.json();
  if (!createRes.ok || !createData.id) {
    throw new Error(`Drive folder create error: ${JSON.stringify(createData)}`);
  }

  return createData.id;
}

async function findExistingChunk(accessToken, folderId, chunkName) {
  const safeName = escapeDriveQueryValue(chunkName);
  const safeFolderId = escapeDriveQueryValue(folderId);
  const query = encodeURIComponent(
    `name = '${safeName}' and '${safeFolderId}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`
  );

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&spaces=drive&fields=files(id,name,size)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Drive chunk check error: ${JSON.stringify(data)}`);
  }

  return Array.isArray(data.files) && data.files.length > 0 ? data.files[0] : null;
}

async function uploadChunkToDrive(accessToken, folderId, chunkName, file) {
  const metadata = {
    name: chunkName,
    parents: [folderId],
  };

  const boundary = "-------UserTestChunkBoundary" + crypto.randomUUID();
  const fileBuffer = await file.arrayBuffer();
  const mimeType = file.type || "video/webm";

  const preamble =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`;

  const epilogue = `\r\n--${boundary}--\r\n`;

  const encoder = new TextEncoder();
  const preambleBytes = encoder.encode(preamble);
  const fileBytes = new Uint8Array(fileBuffer);
  const epilogueBytes = encoder.encode(epilogue);

  const body = new Uint8Array(
    preambleBytes.byteLength + fileBytes.byteLength + epilogueBytes.byteLength
  );
  body.set(preambleBytes, 0);
  body.set(fileBytes, preambleBytes.byteLength);
  body.set(epilogueBytes, preambleBytes.byteLength + fileBytes.byteLength);

  const uploadRes = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );

  const uploadData = await uploadRes.json();
  if (!uploadRes.ok || !uploadData.id) {
    throw new Error(`Drive chunk upload error: ${JSON.stringify(uploadData)}`);
  }

  return uploadData;
}