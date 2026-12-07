const ffmpegModuleUrl =
  "https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.15/dist/esm/index.js";
const ffmpegUtilUrl =
  "https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.2/dist/esm/index.js";
const ffmpegCoreUrl =
  "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";

let ffmpegModulesPromise;

function getErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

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
  const temporaryFiles = new Set();
  let processedSegments = 0;
  let isConcatenating = false;
  ffmpeg.on("progress", ({ progress }) => {
    if (Number.isFinite(progress)) {
      const currentStageProgress = Math.max(0, Math.min(1, progress));
      const totalStages = orderedFiles.length + 1;
      const completedStages = isConcatenating ? orderedFiles.length : processedSegments;
      onProgress?.(
        Math.max(0, Math.min(1, (completedStages + currentStageProgress) / totalStages)),
      );
    }
  });
  ffmpeg.on("log", ({ type, message }) => {
    onLog?.(`[${type}] ${message}`);
  });

  async function removeTemporaryFile(filename) {
    if (!temporaryFiles.has(filename)) {
      return;
    }

    try {
      await ffmpeg.deleteFile(filename);
      temporaryFiles.delete(filename);
      onLog?.(`Fichier temporaire supprimé : ${filename}`);
    } catch (error) {
      onLog?.(
        `[AVERTISSEMENT] Impossible de supprimer ${filename} du système virtuel : ${getErrorMessage(error)}`,
      );
    }
  }

  try {
    onStatus?.("Chargement du moteur FFmpeg…");
    await ffmpeg.load({
      classWorkerURL: new URL("./ffmpeg-worker-bootstrap.js", import.meta.url).href,
      coreURL: await toBlobURL(`${ffmpegCoreUrl}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${ffmpegCoreUrl}/ffmpeg-core.wasm`, "application/wasm"),
    });

    const successfulSegments = [];
    const skippedSegments = [];
    const videoFilter =
      "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black,fps=24";

    for (const [index, file] of orderedFiles.entries()) {
      const inputName = `part-${String(index).padStart(4, "0")}.webm`;
      const segmentName = `seg-${String(index).padStart(4, "0")}.mp4`;
      onStatus?.(`Conversion du morceau ${index + 1}/${orderedFiles.length}…`);
      onLog?.(
        `Ordre naturel ${index + 1}/${orderedFiles.length} : ${file.name} → ${inputName} → ${segmentName}`,
      );

      try {
        const fileData = await fetchFile(file);
        temporaryFiles.add(inputName);
        await ffmpeg.writeFile(inputName, fileData);
        onLog?.(`Écrit dans le système virtuel : ${inputName} (${fileData.byteLength} octets)`);

        const ffmpegArguments = [
          "-err_detect",
          "ignore_err",
          "-i",
          inputName,
          "-vf",
          videoFilter,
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
          segmentName,
        ];
        onLog?.(`Commande FFmpeg pour ${file.name} : ffmpeg ${ffmpegArguments.join(" ")}`);
        temporaryFiles.add(segmentName);
        const exitCode = await ffmpeg.exec(ffmpegArguments);
        if (exitCode !== 0) {
          throw new Error(`FFmpeg a terminé avec le code ${exitCode}.`);
        }

        const virtualFiles = await ffmpeg.listDir("/");
        if (!virtualFiles.some(({ name }) => name === segmentName)) {
          throw new Error(`FFmpeg n’a pas créé le segment intermédiaire ${segmentName}.`);
        }
        const segment = await ffmpeg.readFile(segmentName);
        if (!(segment instanceof Uint8Array) || segment.byteLength === 0) {
          throw new Error(`Le segment intermédiaire ${segmentName} est vide ou illisible.`);
        }

        successfulSegments.push(segmentName);
        onLog?.(`Morceau converti avec succès : ${file.name} → ${segmentName}`);
      } catch (error) {
        skippedSegments.push(file.name);
        onLog?.(
          `[ÉCHEC] Conversion complète de ${file.name} impossible; morceau ignoré : ${getErrorMessage(error)}`,
        );
        await removeTemporaryFile(segmentName);
      } finally {
        processedSegments = index + 1;
        onProgress?.(processedSegments / (orderedFiles.length + 1));
        await removeTemporaryFile(inputName);
      }
    }

    if (successfulSegments.length === 0) {
      throw new Error("Aucun morceau n’a pu être converti en MP4.");
    }

    const concatList = successfulSegments.map((name) => `file '${name}'`).join("\n");
    temporaryFiles.add("concat_list.txt");
    await ffmpeg.writeFile("concat_list.txt", new TextEncoder().encode(`${concatList}\n`));
    onLog?.(`Segments intermédiaires retenus : ${successfulSegments.join(", ")}`);
    onLog?.(`Contenu de concat_list.txt :\n${concatList}`);

    onStatus?.(
      skippedSegments.length > 0
        ? `Assemblage de ${successfulSegments.length} morceaux convertis (${skippedSegments.length} ignoré${skippedSegments.length > 1 ? "s" : ""})…`
        : "Assemblage des morceaux convertis…",
    );
    isConcatenating = true;
    const concatArguments = [
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      "concat_list.txt",
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      outputFilename,
    ];
    onLog?.(`Commande FFmpeg d’assemblage : ffmpeg ${concatArguments.join(" ")}`);
    temporaryFiles.add(outputFilename);
    const exitCode = await ffmpeg.exec(concatArguments);
    if (exitCode !== 0) {
      throw new Error(`L’assemblage FFmpeg a terminé avec le code ${exitCode}.`);
    }

    const output = await ffmpeg.readFile(outputFilename);
    if (!(output instanceof Uint8Array) || output.byteLength === 0) {
      throw new Error("FFmpeg n’a pas généré de fichier vidéo lisible.");
    }

    onProgress?.(1);
    return {
      blob: new Blob([output], { type: "video/mp4" }),
      skippedSegments,
    };
  } finally {
    for (const filename of temporaryFiles) {
      await removeTemporaryFile(filename);
    }
    ffmpeg.terminate();
  }
}
