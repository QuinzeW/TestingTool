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
  { onLog, onProgress, onStatus, outputFilename = "session-assembled.mp4" } = {},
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
  ffmpeg.on("log", ({ type, message }) => {
    onLog?.(`[${type}] ${message}`);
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
      onLog?.(
        `Ordre naturel ${index + 1}/${orderedFiles.length} : ${file.name} → ${inputName}`,
      );
      const fileData = await fetchFile(file);
      const fileSize = fileData.byteLength;
      await ffmpeg.writeFile(inputName, fileData);
      inputNames.push(inputName);
      onLog?.(`Écrit dans le système virtuel : ${inputName} (${fileSize} octets)`);
    }

    const virtualFiles = await ffmpeg.listDir("/");
    const virtualFileNames = new Set(virtualFiles.map(({ name }) => name));
    const missingFiles = inputNames.filter((inputName) => !virtualFileNames.has(inputName));
    if (missingFiles.length > 0) {
      throw new Error(
        `Fichiers absents du système virtuel FFmpeg : ${missingFiles.join(", ")}.`,
      );
    }

    const concatList = inputNames.map((inputName) => `file '${inputName}'`).join("\n");
    await ffmpeg.writeFile("concat_list.txt", new TextEncoder().encode(`${concatList}\n`));
    const filesAfterConcatListWrite = await ffmpeg.listDir("/");
    if (!filesAfterConcatListWrite.some(({ name }) => name === "concat_list.txt")) {
      throw new Error("FFmpeg n’a pas écrit concat_list.txt dans son système virtuel.");
    }
    onLog?.(`Fichiers confirmés dans le système virtuel : ${inputNames.join(", ")}`);
    onLog?.(`Contenu de concat_list.txt :\n${concatList}`);

    onStatus?.("Ré-encodage de la vidéo en MP4 H.264/AAC…");
    const ffmpegArguments = [
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      "concat_list.txt",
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
    ];
    onLog?.(`Commande FFmpeg : ffmpeg ${ffmpegArguments.join(" ")}`);
    const exitCode = await ffmpeg.exec(ffmpegArguments);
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
