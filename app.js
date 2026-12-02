import {
  configurationStorageKey,
  defaultWorkerUrl,
  loadConfiguration,
  validateHttpUrl,
} from "./configuration.js";

const recorder = document.querySelector(".recorder");
const appShell = document.querySelector(".app-shell");
const isWidgetMode = new URLSearchParams(window.location.search).get("view") === "widget";
if (isWidgetMode) {
  appShell.classList.add("is-widget");
  document.title = "TestingTool — Widget";
}
const recordButton = document.querySelector("#record-button");
const recordButtonLabel = document.querySelector("#record-button-label");
const collapseButton = document.querySelector("#collapse-button");
const widgetOpenSiteButton = document.querySelector("#widget-open-site-button");
const openWidgetButton = document.querySelector("#open-widget-button");
const previewHelpButton = document.querySelector("#preview-help-button");
const previewHelpDialog = document.querySelector("#preview-help-dialog");
const previewHelpLink = document.querySelector("#preview-help-link");
const previewHelpCloseButton = document.querySelector("#preview-help-close");
const timerOutput = document.querySelector("#timer");
const timerStatus = document.querySelector("#timer-status");
const microphoneStatus = document.querySelector("#microphone-status");
const errorMessage = document.querySelector("#error-message");
const downloadLocalButton = document.querySelector("#download-local-button");
const targetFrame = document.querySelector("#target-frame");
const previewPlaceholder = document.querySelector("#preview-placeholder");
const meterBars = [...document.querySelectorAll("#level-meter span")];
const testerNameInput = document.querySelector("#tester-name");
const testerNameError = document.querySelector("#tester-name-error");
const microphoneSelect = document.querySelector("#microphone-device");
const taskList = document.querySelector("#task-list");
const instructionsToggle = document.querySelector("#instructions-toggle");
const instructionsToggleLabel = document.querySelector("#instructions-toggle-label");
const instructionsContent = document.querySelector("#instructions-content");

const viteUploadEndpoint = import.meta.env?.VITE_UPLOAD_ENDPOINT;
const levelSmoothingMilliseconds = 150;
const autoGainStartRms = 0.025;
const autoGainStopRms = 0.045;
const autoGainSilenceRms = 0.003;
const autoGainTargetRms = 0.06;
const autoGainMaximum = 2.5;
const autoGainChangeThreshold = 0.15;
const maximumUploadAttempts = 6;
const initialRetryDelayMilliseconds = 2000;

let workerUrl = defaultWorkerUrl;
let uploadEndpointOverride;
let mediaRecorder;
let screenStream;
let microphoneStream;
let recordingStream;
let processedAudioStream;
let audioContext;
let microphoneSource;
let analyser;
let gainNode;
let compressorNode;
let outputAnalyser;
let destinationNode;
let analyserSamples;
let outputAnalyserSamples;
let meterInterval;
let timerInterval;
let recordingStartedAt;
let totalRecordedSeconds = 0;
/** @type {Blob[]} */
let allChunks = [];
let pendingUploadChunk;
let nextChunkIndex = 0;
let uploadQueue = Promise.resolve();
let uploadFailure;
let sessionId;
let sessionTimestamp;
let sessionBaseFilename;
let sessionTesterName;
let sessionSegmentCount = 0;
let localFallbackBlob;
let localFallbackFilename;
let screenVideoTrack;
let screenShareEndedHandler;
let isStopping = false;
let finalStopStatus = "Enregistrement terminé";
let smoothedMicrophoneLevel = 0;
let lastMeterUpdateAt = 0;
let activeTesterName = "";
let isPreparing = false;
let isUploading = false;
let isPageLeaving = false;
let isAutoGainActive = false;
let lastAutoGainTarget = 1;

function getDisplayMediaDevices() {
  const opener = window.opener;
  if (opener && !opener.closed) {
    try {
      if (opener.location.origin === window.location.origin) {
        const openerMediaDevices = opener.navigator.mediaDevices;
        if (openerMediaDevices?.getDisplayMedia) {
          return openerMediaDevices;
        }
      }
    } catch (error) {
      if (error?.name !== "SecurityError") {
        throw error;
      }
    }
  }

  return navigator.mediaDevices;
}

function updateTargetUrl(targetUrl) {
  targetFrame.dataset.targetUrl = targetUrl;
  widgetOpenSiteButton.disabled = false;
  previewHelpButton.disabled = false;
  previewHelpLink.href = targetUrl;
  previewHelpLink.textContent = targetUrl;
  if (!isWidgetMode) {
    targetFrame.src = targetUrl;
  }
}

function openTargetSite() {
  const targetUrl = targetFrame.dataset.targetUrl;
  if (targetUrl) {
    window.open(targetUrl, "_blank", "noopener,noreferrer");
  }
}

targetFrame.addEventListener("load", () => {
  if (targetFrame.dataset.targetUrl) {
    previewPlaceholder.hidden = true;
  }
});

function renderTasks(tasks) {
  taskList.replaceChildren();

  if (tasks.length === 0) {
    const emptyTask = document.createElement("li");
    emptyTask.textContent = "Aucune consigne configurée.";
    taskList.append(emptyTask);
    return;
  }

  tasks.forEach((task, index) => {
    const item = document.createElement("li");
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    const text = document.createElement("span");

    label.className = "task-item";
    checkbox.type = "checkbox";
    checkbox.id = `task-checkbox-${index + 1}`;
    text.textContent = task;
    label.append(checkbox, text);
    item.append(label);
    taskList.append(item);
  });
}

async function loadTestConfiguration() {
  if (typeof viteUploadEndpoint === "string" && viteUploadEndpoint.trim()) {
    try {
      uploadEndpointOverride = validateHttpUrl(
        viteUploadEndpoint,
        "VITE_UPLOAD_ENDPOINT",
      );
    } catch (error) {
      console.warn(
        "VITE_UPLOAD_ENDPOINT est invalide ; utilisation du workerUrl configuré.",
        error,
      );
    }
  }

  const { config, warning } = await loadConfiguration();
  workerUrl = uploadEndpointOverride || config.workerUrl;
  updateTargetUrl(config.targetUrl);
  renderTasks(config.tasks);
  if (warning) {
    console.warn(warning);
  }
}

void loadTestConfiguration();

window.addEventListener("storage", async (event) => {
  if (event.key !== configurationStorageKey) {
    return;
  }

  const { config } = await loadConfiguration();
  workerUrl = uploadEndpointOverride || config.workerUrl;
  updateTargetUrl(config.targetUrl);
  renderTasks(config.tasks);
});

widgetOpenSiteButton.addEventListener("click", openTargetSite);
previewHelpButton.addEventListener("click", () => {
  previewHelpDialog.showModal();
});
previewHelpCloseButton.addEventListener("click", () => {
  previewHelpDialog.close();
});

openWidgetButton.addEventListener("click", () => {
  const widgetUrl = new URL(window.location.href);
  widgetUrl.searchParams.set("view", "widget");
  // Keep the opener so widget recording can request capture through the main page.
  window.open(
    widgetUrl.href,
    "_blank",
    "popup=yes,width=420,height=760,resizable=yes,scrollbars=yes",
  );
});

function sanitizeTesterName(name) {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}-]+/gu, "_")
    .replace(/_+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "");
}

function formatTimestamp(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function createSessionId() {
  if (typeof window.crypto?.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  if (!window.crypto?.getRandomValues) {
    throw new Error("La génération sécurisée de l’identifiant de session est indisponible.");
  }

  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const value = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function hasLiveTrack(track) {
  return track?.readyState === "live";
}

function hasActiveDisplayCapture() {
  return hasLiveTrack(screenVideoTrack);
}

function hasActiveMicrophoneCapture() {
  return microphoneStream?.getAudioTracks().some(hasLiveTrack) ?? false;
}

function hasActiveProcessedMicrophone() {
  return processedAudioStream?.getAudioTracks().some(hasLiveTrack) ?? false;
}

function updateRecordingControls() {
  const isRecording = mediaRecorder?.state === "recording";
  const isMissingTesterName = !testerNameInput.value.trim();
  const areCaptureControlsLocked =
    isPreparing || isRecording || isStopping || isUploading;
  const isMicrophoneCaptureActive = hasActiveMicrophoneCapture();
  microphoneStatus.textContent = isRecording
    ? "Micro actif"
    : isMicrophoneCaptureActive
      ? "Micro actif en attente"
      : microphoneSelect.value
        ? "Micro prêt"
        : "Micro non sélectionné";
  testerNameInput.disabled = areCaptureControlsLocked || Boolean(sessionId);
  microphoneSelect.disabled = areCaptureControlsLocked || isMicrophoneCaptureActive;
  recordButton.disabled =
    isPreparing ||
    isStopping ||
    isUploading ||
    (!isRecording && !microphoneSelect.value);
  recordButtonLabel.textContent = isPreparing
    ? "Préparation écran + micro…"
    : isRecording
      ? "Arrêter l’enregistrement"
      : sessionId
        ? "Reprendre l’enregistrement"
        : "Démarrer l’enregistrement";
  recordButton.classList.toggle(
    "is-name-required",
    !isRecording && isMissingTesterName,
  );
}

function clearTesterNameError() {
  testerNameError.hidden = true;
  testerNameInput.removeAttribute("aria-invalid");
}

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

async function refreshMicrophoneDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) {
    showError("La sélection d’un microphone n’est pas prise en charge par ce navigateur.");
    return;
  }

  try {
    const selectedDeviceId = microphoneSelect.value;
    const audioInputs = (await navigator.mediaDevices.enumerateDevices()).filter(
      (device) => device.kind === "audioinput" && device.deviceId,
    );
    microphoneSelect.replaceChildren(new Option("Choisissez un micro", ""));

    audioInputs.forEach((device, index) => {
      microphoneSelect.add(
        new Option(device.label || `Microphone ${index + 1}`, device.deviceId),
      );
    });

    if (audioInputs.some((device) => device.deviceId === selectedDeviceId)) {
      microphoneSelect.value = selectedDeviceId;
    }

    if (audioInputs.length === 0) {
      microphoneSelect.add(new Option("Aucun microphone détecté", ""));
    }
    updateRecordingControls();
  } catch (error) {
    showError(`Impossible de charger la liste des microphones : ${error.message}`);
  }
}

function stopMeterUpdates() {
  if (meterInterval) {
    window.clearInterval(meterInterval);
    meterInterval = undefined;
  }
}

function resetMeterDisplay() {
  meterBars.forEach((bar, index) => {
    bar.style.height = `${[3, 6, 9, 7, 9, 6, 3][index]}px`;
  });
}

function clearDisplayCapture() {
  if (screenVideoTrack && screenShareEndedHandler) {
    screenVideoTrack.removeEventListener("ended", screenShareEndedHandler);
  }

  screenStream?.getTracks().forEach((track) => {
    if (track.readyState !== "ended") {
      track.stop();
    }
  });
  screenStream = undefined;
  screenVideoTrack = undefined;
  screenShareEndedHandler = undefined;
  recordingStream = undefined;
}

function releaseAudioProcessingResources() {
  [
    microphoneSource,
    analyser,
    gainNode,
    compressorNode,
    outputAnalyser,
    destinationNode,
  ].forEach((node) => node?.disconnect());

  processedAudioStream?.getTracks().forEach((track) => {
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

  processedAudioStream = undefined;
  microphoneSource = undefined;
  analyser = undefined;
  gainNode = undefined;
  compressorNode = undefined;
  outputAnalyser = undefined;
  destinationNode = undefined;
  analyserSamples = undefined;
  outputAnalyserSamples = undefined;
  recordingStream = undefined;
  smoothedMicrophoneLevel = 0;
  lastMeterUpdateAt = 0;
  isAutoGainActive = false;
  lastAutoGainTarget = 1;
}

function releaseCaptureResources() {
  stopMeterUpdates();
  clearDisplayCapture();
  microphoneStream?.getTracks().forEach((track) => {
    if (track.readyState !== "ended") {
      track.stop();
    }
  });
  microphoneStream = undefined;
  releaseAudioProcessingResources();
  resetMeterDisplay();
}

function updateMeter() {
  if (
    !analyser ||
    !analyserSamples ||
    !outputAnalyser ||
    !outputAnalyserSamples
  ) {
    return;
  }

  analyser.getFloatTimeDomainData(analyserSamples);
  const inputSumOfSquares = analyserSamples.reduce(
    (sum, sample) => sum + sample ** 2,
    0,
  );
  const inputLevel = Math.sqrt(inputSumOfSquares / analyserSamples.length);
  updateAutomaticGain(inputLevel);

  outputAnalyser.getFloatTimeDomainData(outputAnalyserSamples);
  const outputSumOfSquares = outputAnalyserSamples.reduce(
    (sum, sample) => sum + sample ** 2,
    0,
  );
  const microphoneLevel = Math.sqrt(outputSumOfSquares / outputAnalyserSamples.length);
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

function updateAutomaticGain(inputLevel) {
  if (!gainNode || !audioContext) {
    return;
  }

  if (inputLevel < autoGainSilenceRms || inputLevel >= autoGainStopRms) {
    isAutoGainActive = false;
  } else if (inputLevel < autoGainStartRms) {
    isAutoGainActive = true;
  }

  const targetGain = isAutoGainActive
    ? Math.min(autoGainMaximum, autoGainTargetRms / inputLevel)
    : 1;
  if (Math.abs(targetGain - lastAutoGainTarget) < autoGainChangeThreshold) {
    return;
  }

  const timeConstant = targetGain > lastAutoGainTarget ? 0.4 : 0.8;
  gainNode.gain.setTargetAtTime(targetGain, audioContext.currentTime, timeConstant);
  lastAutoGainTarget = targetGain;
}

function startTimer() {
  recordingStartedAt = Date.now();
  setElapsedTime(totalRecordedSeconds);
  timerInterval = window.setInterval(() => {
    const currentSegmentSeconds = Math.floor((Date.now() - recordingStartedAt) / 1000);
    setElapsedTime(totalRecordedSeconds + currentSegmentSeconds);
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
  timerStatus.hidden = !isRecording && !isStopping;
  timerStatus.textContent =
    isRecording || isStopping ? "Enregistrement en cours" : "";
  updateRecordingControls();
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

function downloadRecording(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function uploadChunk(chunk) {
  const formData = new FormData();
  formData.append("file", chunk.blob, chunk.partFilename);
  formData.append("filename", `${sessionBaseFilename}.webm`);
  formData.append("partFilename", chunk.partFilename);
  formData.append("testerName", activeTesterName);
  formData.append("timestamp", sessionTimestamp);
  formData.append("sessionId", sessionId);
  formData.append("chunkIndex", String(chunk.chunkIndex));
  formData.append("isFinal", String(chunk.isFinal));

  const response = await fetch(workerUrl, {
    method: "POST",
    body: formData,
  });
  if (!response.ok) {
    const error = new Error(`Le Worker a répondu avec le statut ${response.status}.`);
    error.status = response.status;
    throw error;
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

async function uploadChunkWithRetries(chunk) {
  let lastError;

  for (let attempt = 1; attempt <= maximumUploadAttempts; attempt += 1) {
    try {
      await uploadChunk(chunk);
      return;
    } catch (error) {
      lastError = error;
      const retryDelayMilliseconds =
        attempt < maximumUploadAttempts
          ? initialRetryDelayMilliseconds * 2 ** (attempt - 1)
          : undefined;
      console.error("Échec d’envoi d’un morceau WebM.", {
        attempt,
        sessionId,
        chunkIndex: chunk.chunkIndex,
        partFilename: chunk.partFilename,
        sizeBytes: chunk.blob.size,
        httpStatus: error?.status,
        errorMessage: error?.message || String(error),
        maximumUploadAttempts,
        retryDelayMilliseconds,
        error,
        errorStack: error?.stack,
      });

      if (retryDelayMilliseconds !== undefined) {
        await wait(retryDelayMilliseconds);
      }
    }
  }

  console.error("Échec définitif de l’envoi d’un morceau WebM.", {
    sessionId,
    chunkIndex: chunk.chunkIndex,
    partFilename: chunk.partFilename,
    sizeBytes: chunk.blob.size,
    attempts: maximumUploadAttempts,
    error: lastError,
  });
  throw new Error(
    `Échec après ${maximumUploadAttempts} tentatives : ${lastError?.message || "erreur réseau inconnue"}`,
  );
}

function enqueueUploadChunk(chunk) {
  uploadQueue = uploadQueue.then(async () => {
    try {
      if (uploadFailure) {
        return;
      }

      await uploadChunkWithRetries(chunk);
    } catch (error) {
      uploadFailure = { chunkIndex: chunk.chunkIndex, error };
    }
  });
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
  gainNode.channelCount = 1;
  gainNode.gain.setValueAtTime(1, audioContext.currentTime);
  compressorNode = audioContext.createDynamicsCompressor();
  compressorNode.channelCount = 1;
  compressorNode.threshold.setValueAtTime(-24, audioContext.currentTime);
  compressorNode.knee.setValueAtTime(20, audioContext.currentTime);
  compressorNode.ratio.setValueAtTime(2, audioContext.currentTime);
  compressorNode.attack.setValueAtTime(0.01, audioContext.currentTime);
  compressorNode.release.setValueAtTime(0.25, audioContext.currentTime);
  outputAnalyser = audioContext.createAnalyser();
  outputAnalyser.fftSize = 1024;
  outputAnalyser.channelCount = 1;
  destinationNode = audioContext.createMediaStreamDestination();
  destinationNode.channelCount = 1;

  microphoneSource.connect(analyser);
  microphoneSource.connect(gainNode);
  gainNode.connect(compressorNode);
  compressorNode.connect(outputAnalyser);
  outputAnalyser.connect(destinationNode);
  analyserSamples = new Float32Array(analyser.fftSize);
  outputAnalyserSamples = new Float32Array(outputAnalyser.fftSize);
  processedAudioStream = destinationNode.stream;
}

async function handleRecorderStop(activeRecorder) {
  const errors = [];

  isUploading = true;
  updateRecordingControls();
  timerStatus.hidden = false;
  timerStatus.textContent = finalStopStatus;

  if (pendingUploadChunk) {
    enqueueUploadChunk({ ...pendingUploadChunk, isFinal: true });
    pendingUploadChunk = undefined;
  }

  try {
    if (isPageLeaving) {
      releaseCaptureResources();
    } else {
      stopMeterUpdates();
      resetMeterDisplay();
      if (!hasActiveDisplayCapture()) {
        clearDisplayCapture();
      }
    }
  } catch (error) {
    errors.push(`Impossible de libérer les ressources de capture : ${error.message}`);
  }

  try {
    await uploadQueue;
  } catch (error) {
    uploadFailure = {
      chunkIndex: Math.max(0, nextChunkIndex - 1),
      error,
    };
  }

  if (allChunks.length === 0) {
    errors.push("Aucune vidéo n’a été enregistrée.");
  } else {
    try {
      const recording = new Blob(allChunks, {
        type: activeRecorder.mimeType || "video/webm",
      });
      const filename =
        sessionSegmentCount === 1
          ? `${sessionBaseFilename}.webm`
          : `${sessionBaseFilename}_segment-${String(sessionSegmentCount).padStart(2, "0")}.webm`;

      if (uploadFailure) {
        localFallbackBlob = recording;
        localFallbackFilename = filename;
        downloadLocalButton.hidden = false;
      }

      try {
        downloadRecording(recording, filename);
      } catch (error) {
        localFallbackBlob = recording;
        localFallbackFilename = filename;
        downloadLocalButton.hidden = false;
        errors.push(`Impossible de télécharger la capture localement : ${error.message}`);
      }
    } catch (error) {
      errors.push(`Impossible de préparer la capture locale : ${error.message}`);
    }
  }

  mediaRecorder = undefined;
  allChunks = [];
  pendingUploadChunk = undefined;
  isStopping = false;
  isUploading = false;
  updateRecordingControls();
  timerStatus.hidden = false;
  timerStatus.textContent = finalStopStatus;
  if (errors.length) {
    showError(errors.join(" "));
  }
}

async function startRecording() {
  const testerName = sessionTesterName || testerNameInput.value.trim();
  if (!testerName) {
    clearError();
    testerNameError.hidden = false;
    testerNameInput.setAttribute("aria-invalid", "true");
    testerNameInput.focus();
    updateRecordingControls();
    return;
  }
  if (!sanitizeTesterName(testerName)) {
    showError("Le nom doit contenir au moins une lettre ou un chiffre.");
    updateRecordingControls();
    return;
  }
  if (isPreparing || isStopping || isUploading) {
    return;
  }

  const isNewSession = !sessionId;
  const microphoneDeviceId = microphoneSelect.value;
  if (!microphoneDeviceId) {
    showError("Sélectionnez un microphone pour démarrer l’enregistrement.");
    microphoneSelect.focus();
    return;
  }

  clearError();
  activeTesterName = testerName;
  isPreparing = true;
  allChunks = [];
  pendingUploadChunk = undefined;
  if (isNewSession) {
    nextChunkIndex = 0;
    totalRecordedSeconds = 0;
    uploadQueue = Promise.resolve();
    uploadFailure = undefined;
    sessionId = undefined;
    sessionTimestamp = undefined;
    sessionBaseFilename = undefined;
    sessionTesterName = undefined;
    sessionSegmentCount = 0;
    localFallbackBlob = undefined;
    localFallbackFilename = undefined;
    downloadLocalButton.hidden = true;
  }
  recordButton.disabled = true;
  testerNameInput.disabled = true;
  microphoneSelect.disabled = true;
  recordButtonLabel.textContent = "Préparation écran + micro…";

  try {
    const displayMediaDevices = getDisplayMediaDevices();
    if (
      (!hasActiveDisplayCapture() && !displayMediaDevices?.getDisplayMedia) ||
      (!hasActiveMicrophoneCapture() && !navigator.mediaDevices?.getUserMedia)
    ) {
      throw new Error(
        "La capture nécessite un navigateur compatible et une page servie en HTTPS ou sur localhost.",
      );
    }

    if (!window.MediaRecorder) {
      throw new Error("L’enregistrement vidéo n’est pas pris en charge par ce navigateur.");
    }

    if (isNewSession) {
      sessionId = createSessionId();
      sessionTimestamp = formatTimestamp(new Date());
      sessionTesterName = testerName;
      sessionBaseFilename = `${sanitizeTesterName(testerName)}_${sessionTimestamp}`;
      activeTesterName = testerName;
    }

    /** @type {DisplayMediaStreamOptions & {
     * selfBrowserSurface: "include" | "exclude",
     * preferCurrentTab: boolean
     * }} */
    const displayOptions = {
      video: {
        frameRate: { ideal: 24, max: 30 },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
      selfBrowserSurface: "include",
      preferCurrentTab: true,
    };

    if (!hasActiveDisplayCapture()) {
      clearDisplayCapture();
      screenStream = await displayMediaDevices.getDisplayMedia(displayOptions);
      screenVideoTrack = screenStream.getVideoTracks()[0];
      if (!screenVideoTrack) {
        throw new Error("Aucune piste vidéo n’a été fournie par le partage d’écran.");
      }
    }

    if (!hasActiveMicrophoneCapture()) {
      microphoneStream?.getTracks().forEach((track) => track.stop());
      releaseAudioProcessingResources();
      microphoneStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: microphoneDeviceId },
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      });
    }

    if (!hasActiveMicrophoneCapture()) {
      throw new Error("Aucune piste audio n’a été fournie par le microphone.");
    }

    if (!hasActiveProcessedMicrophone()) {
      releaseAudioProcessingResources();
      await setupMicrophoneProcessing();
    } else if (audioContext?.state === "suspended") {
      await audioContext.resume();
    }

    const processedMicrophoneTrack = processedAudioStream.getAudioTracks()[0];
    if (!processedMicrophoneTrack) {
      throw new Error("La piste audio traitée du microphone est indisponible.");
    }

    recordingStream = new MediaStream([screenVideoTrack, processedMicrophoneTrack]);
    mediaRecorder = createWebmRecorder(recordingStream);
    const activeRecorder = mediaRecorder;

    activeRecorder.addEventListener("dataavailable", (event) => {
      if (event.data && event.data.size > 0) {
        const chunkBlob = event.data;
        allChunks.push(chunkBlob);
        const currentIndex = nextChunkIndex++;
        const partFilename =
          `${sessionBaseFilename}_part-${String(currentIndex).padStart(4, "0")}.webm`;
        const chunk = {
          blob: chunkBlob,
          chunkIndex: currentIndex,
          partFilename,
        };

        if (pendingUploadChunk) {
          enqueueUploadChunk({ ...pendingUploadChunk, isFinal: false });
        }
        pendingUploadChunk = chunk;
      }
    });
    activeRecorder.addEventListener(
      "stop",
      () => {
        void handleRecorderStop(activeRecorder);
      },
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

    activeRecorder.start(15_000);
    sessionSegmentCount += 1;
    setRecordingState(true);
    startTimer();
    meterInterval = window.setInterval(updateMeter, 50);

    if (screenVideoTrack && screenShareEndedHandler) {
      screenVideoTrack.removeEventListener("ended", screenShareEndedHandler);
    }
    screenShareEndedHandler = () => {
      if (mediaRecorder?.state === "recording") {
        stopRecording("Partage d’écran arrêté");
      } else {
        clearDisplayCapture();
        showError(
          "Le partage d’écran a été interrompu. Sélectionnez à nouveau une fenêtre pour reprendre.",
        );
        updateRecordingControls();
      }
    };
    screenVideoTrack.addEventListener("ended", screenShareEndedHandler, { once: true });
    if (screenVideoTrack.readyState === "ended") {
      screenShareEndedHandler();
    }
  } catch (error) {
    stopTimer();
    if (isNewSession) {
      releaseCaptureResources();
    } else {
      stopMeterUpdates();
      if (!hasActiveDisplayCapture()) {
        clearDisplayCapture();
      }
      if (!hasActiveMicrophoneCapture()) {
        microphoneStream?.getTracks().forEach((track) => track.stop());
        microphoneStream = undefined;
      }
      if (!hasActiveProcessedMicrophone()) {
        releaseAudioProcessingResources();
      }
    }
    mediaRecorder = undefined;
    allChunks = [];
    pendingUploadChunk = undefined;
    isStopping = false;
    if (isNewSession) {
      nextChunkIndex = 0;
      totalRecordedSeconds = 0;
      uploadQueue = Promise.resolve();
      uploadFailure = undefined;
      sessionId = undefined;
      sessionTimestamp = undefined;
      sessionBaseFilename = undefined;
      sessionTesterName = undefined;
      sessionSegmentCount = 0;
      activeTesterName = "";
      setElapsedTime(0);
      localFallbackBlob = undefined;
      localFallbackFilename = undefined;
      downloadLocalButton.hidden = true;
    }
    setRecordingState(false);

    if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
      showError("Autorisez le partage d’écran et l’accès au microphone pour démarrer.");
    } else if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
      showError("Aucun microphone n’a été détecté sur cet appareil.");
    } else {
      showError(error?.message || "Impossible de démarrer l’enregistrement.");
    }
  } finally {
    isPreparing = false;
    updateRecordingControls();
  }
}

function stopRecording(status = "Enregistrement terminé") {
  if (isStopping || !mediaRecorder || mediaRecorder.state !== "recording") {
    return;
  }

  isStopping = true;
  finalStopStatus = status;
  recordButton.disabled = true;
  const segmentElapsedSeconds = Math.max(
    0,
    Math.floor((Date.now() - recordingStartedAt) / 1000),
  );
  stopTimer();
  totalRecordedSeconds += segmentElapsedSeconds;
  setElapsedTime(totalRecordedSeconds);
  setRecordingState(false);

  try {
    mediaRecorder.stop();
  } catch (error) {
    isStopping = false;
    setRecordingState(true);
    startTimer();
    showError(`Impossible d’arrêter l’enregistrement : ${error.message}`);
    updateRecordingControls();
  }
}

recordButton.addEventListener("click", () => {
  if (mediaRecorder?.state === "recording") {
    stopRecording();
  } else {
    void startRecording();
  }
});

testerNameInput.addEventListener("input", () => {
  if (testerNameInput.value.trim()) {
    clearTesterNameError();
  }
  updateRecordingControls();
});

microphoneSelect.addEventListener("change", () => {
  clearError();
  updateRecordingControls();
});

downloadLocalButton.addEventListener("click", () => {
  if (!localFallbackBlob || !localFallbackFilename) {
    showError("Aucune capture locale de secours n’est disponible.");
    return;
  }

  try {
    downloadRecording(localFallbackBlob, localFallbackFilename);
    downloadLocalButton.hidden = true;
    localFallbackBlob = undefined;
    localFallbackFilename = undefined;
  } catch (error) {
    showError(`Impossible de télécharger la capture locale : ${error.message}`);
  }
});

instructionsToggle.hidden = !isWidgetMode;
instructionsToggle.addEventListener("click", () => {
  const isExpanded = instructionsToggle.getAttribute("aria-expanded") === "true";
  instructionsToggle.setAttribute("aria-expanded", String(!isExpanded));
  instructionsToggleLabel.textContent = isExpanded ? "Afficher" : "Replier";
  instructionsContent.hidden = isExpanded;
});

collapseButton.addEventListener("click", () => {
  const isExpanded = collapseButton.getAttribute("aria-expanded") === "true";
  collapseButton.setAttribute("aria-expanded", String(!isExpanded));
  collapseButton.querySelector(".collapse-label").textContent = isExpanded
    ? "Déplier"
    : "Replier";
  recorder.classList.toggle("is-collapsed", isExpanded);
  appShell.classList.toggle("is-recorder-collapsed", isExpanded);
});

updateRecordingControls();
void refreshMicrophoneDevices();
navigator.mediaDevices?.addEventListener("devicechange", () => {
  void refreshMicrophoneDevices();
});

window.addEventListener("pagehide", () => {
  isPageLeaving = true;
  if (mediaRecorder?.state === "recording") {
    stopRecording("Enregistrement terminé");
  } else {
    stopTimer();
    releaseCaptureResources();
  }
});

window.addEventListener("pageshow", () => {
  isPageLeaving = false;
  updateRecordingControls();
});
