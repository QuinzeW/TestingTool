const recorder = document.querySelector(".recorder");
const recordButton = document.querySelector("#record-button");
const recordButtonLabel = document.querySelector("#record-button-label");
const collapseButton = document.querySelector("#collapse-button");
const timerOutput = document.querySelector("#timer");
const timerStatus = document.querySelector("#timer-status");
const microphoneStatus = document.querySelector("#microphone-status");
const errorMessage = document.querySelector("#error-message");
const targetFrame = document.querySelector("#target-frame");
const previewPlaceholder = document.querySelector("#preview-placeholder");
const captureHint = document.querySelector("#capture-hint");
const gainIndicator = document.querySelector(".input-mode");
const meterBars = [...document.querySelectorAll("#level-meter span")];

const defaultTargetUrl = "https://france-donnees.com/";
const microphoneGain = 1.2;
const levelSmoothingMilliseconds = 150;

let mediaRecorder;
let screenStream;
let microphoneStream;
let recordingStream;
let processedAudioStream;
let audioContext;
let microphoneSource;
let analyser;
let gainNode;
let destinationNode;
let analyserSamples;
let meterInterval;
let timerInterval;
let recordingStartedAt;
let audioChunks = [];
let screenVideoTrack;
let screenShareEndedHandler;
let isStopping = false;
let finalStopStatus = "Enregistrement terminé";
let smoothedMicrophoneLevel = 0;
let lastMeterUpdateAt = 0;

gainIndicator.textContent = `${microphoneGain.toLocaleString("fr-FR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})}×`;

targetFrame.addEventListener("load", () => {
  if (targetFrame.dataset.targetUrl) {
    previewPlaceholder.hidden = true;
  }
});

async function loadTargetFrame() {
  let targetUrl = defaultTargetUrl;

  try {
    const configUrl = new URL("./public/config.json", document.baseURI);
    const response = await fetch(configUrl, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Le serveur a répondu avec le statut ${response.status}.`);
    }

    const config = await response.json();
    if (typeof config.targetUrl !== "string") {
      throw new Error("La propriété targetUrl doit être une chaîne de caractères.");
    }

    const parsedUrl = new URL(config.targetUrl);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error("L’URL cible doit utiliser HTTP ou HTTPS.");
    }
    targetUrl = parsedUrl.href;
  } catch (error) {
    console.warn(
      `Impossible de charger public/config.json ; utilisation de ${defaultTargetUrl}.`,
      error,
    );
  }

  targetFrame.dataset.targetUrl = targetUrl;
  targetFrame.src = targetUrl;
}

void loadTargetFrame();

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function setElapsedTime(seconds) {
  timerOutput.textContent = formatTime(seconds);
}

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
}

function clearError() {
  errorMessage.textContent = "";
  errorMessage.hidden = true;
}

function releaseCaptureResources() {
  if (meterInterval) {
    window.clearInterval(meterInterval);
    meterInterval = undefined;
  }

  if (screenVideoTrack && screenShareEndedHandler) {
    screenVideoTrack.removeEventListener("ended", screenShareEndedHandler);
  }

  [microphoneSource, analyser, gainNode].forEach((node) => node?.disconnect());

  const tracks = new Set(
    [recordingStream, processedAudioStream, screenStream, microphoneStream]
      .filter(Boolean)
      .flatMap((stream) => stream.getTracks()),
  );
  tracks.forEach((track) => {
    if (track.readyState !== "ended") {
      track.stop();
    }
  });

  if (audioContext) {
    const context = audioContext;
    audioContext = undefined;
    context.close().catch((error) => {
      console.error("Impossible de fermer le contexte audio.", error);
    });
  }

  screenStream = undefined;
  microphoneStream = undefined;
  recordingStream = undefined;
  processedAudioStream = undefined;
  microphoneSource = undefined;
  analyser = undefined;
  gainNode = undefined;
  destinationNode = undefined;
  analyserSamples = undefined;
  screenVideoTrack = undefined;
  screenShareEndedHandler = undefined;
  smoothedMicrophoneLevel = 0;
  lastMeterUpdateAt = 0;

  meterBars.forEach((bar, index) => {
    bar.style.height = `${[3, 6, 9, 7, 9, 6, 3][index]}px`;
  });
}

function updateMeter() {
  if (!analyser || !analyserSamples) {
    return;
  }

  analyser.getFloatTimeDomainData(analyserSamples);
  const sumOfSquares = analyserSamples.reduce((sum, sample) => sum + sample ** 2, 0);
  const microphoneLevel = Math.sqrt(sumOfSquares / analyserSamples.length);
  const now = performance.now();
  const elapsedMilliseconds = lastMeterUpdateAt
    ? Math.min(now - lastMeterUpdateAt, 500)
    : 50;
  lastMeterUpdateAt = now;

  const smoothing =
    1 - Math.exp(-elapsedMilliseconds / levelSmoothingMilliseconds);
  smoothedMicrophoneLevel +=
    (microphoneLevel - smoothedMicrophoneLevel) * smoothing;

  const level = Math.min(1, smoothedMicrophoneLevel / 0.2);
  const barProfile = [0.35, 0.55, 0.8, 1, 0.85, 0.58, 0.32];
  meterBars.forEach((bar, index) => {
    const height = 3 + Math.round(level * barProfile[index] * 10);
    bar.style.height = `${height}px`;
  });
}

function startTimer() {
  recordingStartedAt = Date.now();
  timerInterval = window.setInterval(() => {
    setElapsedTime(Math.floor((Date.now() - recordingStartedAt) / 1000));
  }, 250);
}

function stopTimer() {
  if (timerInterval) {
    window.clearInterval(timerInterval);
    timerInterval = undefined;
  }
}

function setRecordingState(isRecording) {
  recorder.classList.toggle("is-recording", isRecording);
  recordButton.classList.toggle("is-recording", isRecording);
  recordButton.setAttribute("aria-pressed", String(isRecording));
  recordButtonLabel.textContent = isRecording
    ? "Arrêter l’enregistrement"
    : "Démarrer l’enregistrement";
  microphoneStatus.textContent = isRecording ? "Micro actif" : "Micro prêt";
  timerStatus.textContent = isRecording ? "Enregistrement en cours" : "Prêt à enregistrer";
  captureHint.textContent = isRecording
    ? "Capture de l’écran et du micro en cours."
    : "Dans la boîte de dialogue, sélectionnez l’onglet de test ou votre écran.";
}

function createWebmRecorder(stream) {
  const mimeTypes = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const canCheckMimeTypes = typeof MediaRecorder.isTypeSupported === "function";
  let lastError;

  for (const mimeType of mimeTypes) {
    if (canCheckMimeTypes && !MediaRecorder.isTypeSupported(mimeType)) {
      continue;
    }

    try {
      return new MediaRecorder(stream, { mimeType });
    } catch (error) {
      lastError = error;
    }
  }

  if (!canCheckMimeTypes) {
    try {
      return new MediaRecorder(stream);
    } catch (error) {
      lastError = error;
    }
  }

  if (lastError) {
    throw new Error(`Impossible de créer une vidéo WebM : ${lastError.message}`);
  }
  throw new Error("Ce navigateur ne prend pas en charge l’enregistrement vidéo WebM.");
}

function downloadRecording(blob) {
  if (blob.size === 0) {
    showError("Le fichier vidéo est vide. Vérifiez les sources capturées et réessayez.");
    return;
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `testingtool-${new Date().toISOString().replace(/[:.]/g, "-")}.webm`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function setupMicrophoneProcessing() {
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) {
    throw new Error("Le traitement audio Web Audio n’est pas pris en charge.");
  }

  audioContext = new AudioContextConstructor();
  await audioContext.resume();

  microphoneSource = audioContext.createMediaStreamSource(microphoneStream);
  analyser = audioContext.createAnalyser();
  analyser.fftSize = 1024;
  gainNode = audioContext.createGain();
  gainNode.gain.setValueAtTime(microphoneGain, audioContext.currentTime);
  destinationNode = audioContext.createMediaStreamDestination();

  microphoneSource.connect(analyser);
  microphoneSource.connect(gainNode);
  gainNode.connect(destinationNode);

  analyserSamples = new Float32Array(analyser.fftSize);
  processedAudioStream = destinationNode.stream;
}

function handleRecorderStop(activeRecorder) {
  const recording = new Blob(audioChunks, {
    type: activeRecorder.mimeType || "video/webm",
  });

  try {
    downloadRecording(recording);
  } catch (error) {
    showError(`Impossible de télécharger l’enregistrement : ${error.message}`);
  } finally {
    releaseCaptureResources();
    mediaRecorder = undefined;
    audioChunks = [];
    isStopping = false;
    recordButton.disabled = false;
    timerStatus.textContent = finalStopStatus;
  }
}

async function startRecording() {
  clearError();
  recordButton.disabled = true;
  recordButtonLabel.textContent = "Préparation écran + micro…";

  try {
    if (
      !navigator.mediaDevices?.getDisplayMedia ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      throw new Error(
        "La capture nécessite un navigateur compatible et une page servie en HTTPS ou sur localhost.",
      );
    }

    if (!window.MediaRecorder) {
      throw new Error("L’enregistrement vidéo n’est pas pris en charge par ce navigateur.");
    }

    /** @type {DisplayMediaStreamOptions & { preferCurrentTab: boolean }} */
    const displayOptions = {
      video: true,
      audio: false,
      preferCurrentTab: true,
    };
    screenStream = await navigator.mediaDevices.getDisplayMedia(displayOptions);
    microphoneStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });

    const videoTracks = screenStream.getVideoTracks();
    const microphoneTracks = microphoneStream.getAudioTracks();
    if (videoTracks.length === 0) {
      throw new Error("Aucune piste vidéo n’a été fournie par le partage d’écran.");
    }
    if (microphoneTracks.length === 0) {
      throw new Error("Aucune piste audio n’a été fournie par le microphone.");
    }

    screenVideoTrack = videoTracks[0];
    await setupMicrophoneProcessing();

    const processedMicrophoneTrack = processedAudioStream.getAudioTracks()[0];
    if (!processedMicrophoneTrack) {
      throw new Error("La piste audio traitée du microphone est indisponible.");
    }

    recordingStream = new MediaStream([screenVideoTrack, processedMicrophoneTrack]);
    mediaRecorder = createWebmRecorder(recordingStream);
    const activeRecorder = mediaRecorder;

    audioChunks = [];
    activeRecorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) {
        audioChunks.push(event.data);
      }
    });
    activeRecorder.addEventListener(
      "stop",
      () => handleRecorderStop(activeRecorder),
      { once: true },
    );
    activeRecorder.addEventListener(
      "error",
      (event) => {
        const detail = event.error?.message || "Erreur inconnue";
        showError(`L’enregistrement a échoué : ${detail}`);
        if (activeRecorder.state === "recording") {
          stopRecording("Enregistrement interrompu");
        }
      },
      { once: true },
    );

    activeRecorder.start(250);
    setElapsedTime(0);
    setRecordingState(true);
    startTimer();
    meterInterval = window.setInterval(updateMeter, 50);

    screenShareEndedHandler = () => {
      stopRecording("Partage d’écran arrêté");
    };
    screenVideoTrack.addEventListener("ended", screenShareEndedHandler, { once: true });
    if (screenVideoTrack.readyState === "ended") {
      screenShareEndedHandler();
    }
  } catch (error) {
    stopTimer();
    releaseCaptureResources();
    mediaRecorder = undefined;
    audioChunks = [];
    isStopping = false;
    setRecordingState(false);

    if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
      showError("Autorisez le partage d’écran et l’accès au microphone pour démarrer.");
    } else if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
      showError("Aucun microphone n’a été détecté sur cet appareil.");
    } else {
      showError(error?.message || "Impossible de démarrer l’enregistrement.");
    }
  } finally {
    recordButton.disabled = isStopping;
  }
}

function stopRecording(status = "Enregistrement terminé") {
  if (isStopping || !mediaRecorder || mediaRecorder.state !== "recording") {
    return;
  }

  isStopping = true;
  finalStopStatus = status;
  recordButton.disabled = true;
  stopTimer();
  setElapsedTime(Math.floor((Date.now() - recordingStartedAt) / 1000));
  setRecordingState(false);
  timerStatus.textContent = "Finalisation du fichier…";

  try {
    mediaRecorder.stop();
  } catch (error) {
    isStopping = false;
    recordButton.disabled = false;
    setRecordingState(true);
    showError(`Impossible d’arrêter l’enregistrement : ${error.message}`);
  }
}

recordButton.addEventListener("click", () => {
  if (mediaRecorder?.state === "recording") {
    stopRecording();
  } else {
    void startRecording();
  }
});

collapseButton.addEventListener("click", () => {
  const isExpanded = collapseButton.getAttribute("aria-expanded") === "true";
  collapseButton.setAttribute("aria-expanded", String(!isExpanded));
  collapseButton.querySelector(".collapse-label").textContent = isExpanded
    ? "Déplier"
    : "Replier";
  recorder.classList.toggle("is-collapsed", isExpanded);
});

window.addEventListener("pagehide", () => {
  if (mediaRecorder?.state === "recording") {
    stopRecording("Enregistrement terminé");
  } else {
    stopTimer();
    releaseCaptureResources();
  }
});
