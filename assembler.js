const ffmpegModuleUrl =
  "https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.15/dist/esm/index.js";
const ffmpegUtilUrl =
  "https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.2/dist/esm/index.js";
const ffmpegCoreUrl =
  "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";

let ffmpegModulesPromise;

async function loadFfmpegModules() {
  if (!ffmpegModulesPromise) {
    ffmpegModulesPromise = Promise.all([
      import(ffmpegModuleUrl),
      import(ffmpegUtilUrl),
    ]).catch((error) => {
      ffmpegModulesPromise = undefined;
      throw new Error(`Impossible de charger FFmpeg depuis le CDN : ${error.message}`);
    });
  }

  return ffmpegModulesPromise;
}

export async function assembleWebmParts(
  files,
  { onProgress, onStatus, outputFilename = "session-assembled.mp4" } = {},
) {
  const orderedFiles = [...files].sort((first, second) =>
    first.name.localeCompare(second.name, undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );
  if (orderedFiles.length === 0) {
    throw new Error("Sélectionnez au moins un fichier WebM.");
  }

  const [{ FFmpeg }, { toBlobURL, fetchFile }] = await loadFfmpegModules();
  const ffmpeg = new FFmpeg();
  ffmpeg.on("progress", ({ progress }) => {
    if (Number.isFinite(progress)) {
      onProgress?.(Math.max(0, Math.min(1, progress)));
    }
  });

  try {
    onStatus?.("Chargement du moteur FFmpeg…");
    await ffmpeg.load({
      classWorkerURL: new URL("./ffmpeg-worker-bootstrap.js", import.meta.url).href,
      coreURL: await toBlobURL(`${ffmpegCoreUrl}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${ffmpegCoreUrl}/ffmpeg-core.wasm`, "application/wasm"),
    });

    const inputNames = [];
    for (const [index, file] of orderedFiles.entries()) {
      const inputName = `part-${String(index).padStart(4, "0")}.webm`;
      onStatus?.(`Chargement du morceau ${index + 1}/${orderedFiles.length}…`);
      await ffmpeg.writeFile(inputName, await fetchFile(file));
      inputNames.push(inputName);
    }

    onStatus?.("Ré-encodage de la vidéo en MP4 H.264/AAC…");
    const inputSource =
      inputNames.length === 1 ? inputNames[0] : `concat:${inputNames.join("|")}`;
    const exitCode = await ffmpeg.exec([
      "-f",
      "webm",
      "-i",
      inputSource,
      "-vf",
      "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black,fps=24",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "28",
      "-pix_fmt",
      "yuv420p",
      "-threads",
      "1",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-movflags",
      "+faststart",
      outputFilename,
    ]);
    if (exitCode !== 0) {
      throw new Error(`FFmpeg a terminé avec le code ${exitCode}.`);
    }

    const output = await ffmpeg.readFile(outputFilename);
    if (!(output instanceof Uint8Array)) {
      throw new Error("FFmpeg n’a pas généré de fichier vidéo lisible.");
    }

    return new Blob([output], { type: "video/mp4" });
  } finally {
    ffmpeg.terminate();
  }
}
