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
}
const recordButton = document.querySelector("#record-button");
const recordButtonLabel = document.querySelector("#record-button-label");
const collapseButton = document.querySelector("#collapse-button");
const widgetNoticeCollapseButton = document.querySelector("#widget-notice-collapse-button");
const widgetOpenSiteButton = document.querySelector("#widget-open-site-button");
const openWidgetButton = document.querySelector("#open-widget-button");
const focusWidgetButton = document.querySelector("#focus-widget-button");
const closeWidgetButton = document.querySelector("#close-widget-button");
const previewHelpButton = document.querySelector("#preview-help-button");
const previewHelpDialog = document.querySelector("#preview-help-dialog");
const previewHelpLink = document.querySelector("#preview-help-link");
const previewHelpCloseButton = document.querySelector("#preview-help-close");
const timerOutput = document.querySelector("#timer");
const timerStatus = document.querySelector("#timer-status");
const collapsedRecordingTimes = [
  ...document.querySelectorAll(".collapsed-recording-time"),
];
const collapsedRecordingMeterFills = [
  ...document.querySelectorAll(".collapsed-recording-meter-fill"),
];
const collapsedRecordingMeters = [
  ...document.querySelectorAll(".collapsed-recording-meter"),
];
const microphoneStatus = document.querySelector("#microphone-status");
const microphoneCard = document.querySelector(".microphone-card");
const errorMessage = document.querySelector("#error-message");
const targetFrame = document.querySelector("#target-frame");
const previewPlaceholder = document.querySelector("#preview-placeholder");
const levelMeter = document.querySelector("#level-meter");
const meterFill = document.querySelector("#level-meter-fill");
const testerNameInput = document.querySelector("#tester-name");
const testerNameError = document.querySelector("#tester-name-error");
const microphoneChoiceField = document.querySelector("#microphone-choice-field");
const microphoneSelect = document.querySelector("#microphone-device");
const discoverMicrophonesButton = document.querySelector("#discover-microphones-button");
const taskList = document.querySelector("#task-list");
const taskCounter = document.querySelector("#task-counter");
const taskPreviousButton = document.querySelector("#task-previous");
const taskNextButton = document.querySelector("#task-next");
const welcomeDialog = document.querySelector("#welcome-dialog");
const welcomeText = document.querySelector("#welcome-text");
const welcomeAccessButton = document.querySelector("#welcome-access-button");

const viteUploadEndpoint = import.meta.env?.VITE_UPLOAD_ENDPOINT;
const chunkIntervalMilliseconds = 60_000;
const uploadAttemptCount = 4;
const uploadTimeoutMilliseconds = 60_000;
const levelSmoothingMilliseconds = 150;
const autoGainStartRms = 0.025;
const autoGainStopRms = 0.045;
const autoGainSilenceRms = 0.003;
const autoGainTargetRms = 0.06;
const autoGainMaximum = 2.5;
const autoGainChangeThreshold = 0.15;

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
let recorderRotationTimer;
let recordingStartedAt;
let totalRecordedSeconds = 0;
let recordedChunkCount = 0;
let nextChunkIndex = 0;
let uploadQueue = Promise.resolve();
const queuedUploadChunkIndexes = new Set();
const activeUploadChunkIndexes = new Set();
let sessionId;
let sessionTimestamp;
let sessionBaseFilename;
let sessionTesterName;
let screenVideoTrack;
let screenShareEndedHandler;
let isStopping = false;
let isRotatingRecorder = false;
let finalStopStatus = "Enregistrement terminé";
let smoothedMicrophoneLevel = 0;
let lastMeterUpdateAt = 0;
let activeTesterName = "";
let isPreparing = false;
let isPageLeaving = false;
let isDiscoveringMicrophones = false;
let hasStartedRecordingSession = false;
let isAutoGainActive = false;
let lastAutoGainTarget = 1;
let widgetWindow;
let widgetWindowPollInterval;
let configuredTasks = [];
let currentTaskIndex = 0;

function postWidgetMessage(message) {
  if (!isWidgetMode || !window.opener || window.opener.closed) {
    return;
  }

  window.opener.postMessage(message, window.location.origin);
}

function getRecordingStateSnapshot() {
  return {
    type: "widget-state",
    recording: recorder.classList.contains("is-recording"),
    preparing: isPreparing,
    stopping: isStopping,
    timer: timerOutput.textContent,
    timerStatus: timerStatus.textContent,
    timerStatusHidden: timerStatus.hidden,
    recordButtonLabel: recordButtonLabel.textContent,
    recordButtonDisabled: recordButton.disabled,
    recordButtonNameRequired: recordButton.classList.contains("is-name-required"),
    recordButtonPressed: recordButton.getAttribute("aria-pressed"),
    microphoneCardHidden: microphoneCard.hidden,
    microphoneStatus: microphoneStatus.textContent,
    microphoneLevel: levelMeter.getAttribute("aria-valuenow"),
    microphoneChoiceHidden: microphoneChoiceField.hidden,
    microphoneSelectDisabled: microphoneSelect.disabled,
    microphoneSelectValue: microphoneSelect.value,
    microphoneOptions: [...microphoneSelect.options].map(({ value, textContent }) => ({
      value,
      label: textContent,
    })),
    discoverButtonHidden: discoverMicrophonesButton.hidden,
    discoverButtonDisabled: discoverMicrophonesButton.disabled,
    testerName: testerNameInput.value,
    testerNameDisabled: testerNameInput.disabled,
    testerNameErrorHidden: testerNameError.hidden,
    meterWidth: meterFill.style.width,
    error: errorMessage.textContent,
    errorHidden: errorMessage.hidden,
    openSiteDisabled: widgetOpenSiteButton.disabled,
    targetUrl: targetFrame.dataset.targetUrl || "",
  };
}

function syncWidgetState() {
  if (isWidgetMode) {
    return;
  }

  if (!widgetWindow || widgetWindow.closed) {
    return;
  }

  widgetWindow.postMessage(getRecordingStateSnapshot(), window.location.origin);
}

function renderWidgetState(state) {
  if (!isWidgetMode) {
    return;
  }

  const optionsSignature = JSON.stringify(state.microphoneOptions);
  if (optionsSignature !== lastWidgetMicrophoneOptionsSignature) {
    microphoneSelect.replaceChildren(
      ...state.microphoneOptions.map(({ value, label }) => new Option(label, value)),
    );
    lastWidgetMicrophoneOptionsSignature = optionsSignature;
  }

  if (testerNameInput.value !== state.testerName) {
    testerNameInput.value = state.testerName;
  }
  if (microphoneSelect.value !== state.microphoneSelectValue) {
    microphoneSelect.value = state.microphoneSelectValue;
  }

  recorder.classList.toggle("is-recording", state.recording);
  recordButton.classList.toggle("is-recording", state.recording);
  recordButtonLabel.textContent = state.recordButtonLabel;
  recordButton.disabled = state.recordButtonDisabled;
  recordButton.classList.toggle("is-name-required", state.recordButtonNameRequired);
  recordButton.setAttribute("aria-pressed", state.recordButtonPressed);
  timerOutput.textContent = state.timer;
  timerStatus.textContent = state.timerStatus;
  timerStatus.hidden = state.timerStatusHidden;
  microphoneCard.hidden = state.microphoneCardHidden;
  microphoneStatus.textContent = state.microphoneStatus;
  levelMeter.setAttribute("aria-valuenow", state.microphoneLevel || "0");
  meterFill.style.width = state.meterWidth;
  microphoneChoiceField.hidden = state.microphoneChoiceHidden;
  microphoneSelect.disabled = state.microphoneSelectDisabled;
  discoverMicrophonesButton.hidden = state.discoverButtonHidden;
  discoverMicrophonesButton.disabled = state.discoverButtonDisabled;
  testerNameInput.disabled = state.testerNameDisabled;
  testerNameError.hidden = state.testerNameErrorHidden;
  errorMessage.textContent = state.error;
  errorMessage.hidden = state.errorHidden;
  widgetOpenSiteButton.disabled = state.openSiteDisabled;
  targetFrame.dataset.targetUrl = state.targetUrl;
  previewHelpButton.disabled = !state.targetUrl;
  if (state.targetUrl) {
    previewHelpLink.href = state.targetUrl;
    previewHelpLink.textContent = state.targetUrl;
  }
}

let lastWidgetMicrophoneOptionsSignature = "";

function handleWidgetMessage(event) {
  if (event.origin !== window.location.origin || event.source !== widgetWindow) {
    return;
  }

  const { data } = event;
  if (!data || typeof data !== "object") {
    return;
  }

  if (data.type === "widget-ready") {
    appShell.classList.add("is-widget-open");
    syncWidgetState();
    return;
  }

  if (data.type === "widget-closing") {
    appShell.classList.remove("is-widget-open");
    return;
  }

  if (data.type !== "widget-command") {
    return;
  }

  if (data.command === "update-inputs") {
    clearError();
    if (typeof data.testerName === "string" && !testerNameInput.disabled) {
      testerNameInput.value = data.testerName;
      if (data.testerName.trim()) {
        clearTesterNameError();
      }
    }
    if (
      typeof data.microphoneId === "string" &&
      !microphoneSelect.disabled &&
      [...microphoneSelect.options].some(({ value }) => value === data.microphoneId)
    ) {
      microphoneSelect.value = data.microphoneId;
    }
    updateRecordingControls();
  } else if (data.command === "toggle-recording") {
    if (mediaRecorder?.state === "recording" || isRotatingRecorder) {
      stopRecording();
      return;
    }

    if (typeof data.testerName === "string" && !sessionId) {
      testerNameInput.value = data.testerName;
    }
    if (
      typeof data.microphoneId === "string" &&
      [...microphoneSelect.options].some(({ value }) => value === data.microphoneId)
    ) {
      microphoneSelect.value = data.microphoneId;
    }
    void startRecording();
  } else if (data.command === "discover-microphones") {
    void discoverMicrophones();
  }
}

function restoreMainRecorderDisplay() {
  appShell.classList.remove("is-widget-open");
}

function checkWidgetWindow() {
  if (!widgetWindow?.closed) {
    return;
  }

  if (widgetWindowPollInterval) {
    window.clearInterval(widgetWindowPollInterval);
    widgetWindowPollInterval = undefined;
  }
  widgetWindow = undefined;
  restoreMainRecorderDisplay();
  updateRecordingControls();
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
  syncWidgetState();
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
  configuredTasks = tasks;
  taskList.replaceChildren();

  if (tasks.length === 0) {
    const emptyTask = document.createElement("p");
    emptyTask.textContent = "Aucune consigne configurée.";
    taskList.append(emptyTask);
    taskCounter.textContent = "Consigne 0/0";
    taskPreviousButton.disabled = true;
    taskNextButton.disabled = true;
    return;
  }

  currentTaskIndex = Math.min(currentTaskIndex, tasks.length - 1);
  const task = document.createElement("p");
  task.className = "task-item";
  task.textContent = tasks[currentTaskIndex];
  task.style.whiteSpace = "pre-line";
  taskList.append(task);
  taskCounter.textContent = `Consigne ${currentTaskIndex + 1}/${tasks.length}`;
  taskPreviousButton.disabled = currentTaskIndex === 0;
  taskNextButton.disabled = currentTaskIndex === tasks.length - 1;
}

function changeTask(offset) {
  if (configuredTasks.length === 0) {
    return;
  }
  const nextIndex = currentTaskIndex + offset;
  if (nextIndex < 0 || nextIndex >= configuredTasks.length) {
    return;
  }
  currentTaskIndex = nextIndex;
  renderTasks(configuredTasks);
}

taskPreviousButton.addEventListener("click", () => changeTask(-1));
taskNextButton.addEventListener("click", () => changeTask(1));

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

  let remoteTasks = config.tasks;
  let remoteWelcomeText = config.welcomeText;

  try {
    const response = await fetch(`./public/consignes.json?t=${Date.now()}`, {
      cache: "no-store",
    });
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data.tasks)) {
        remoteTasks = data.tasks;
      }
      if (typeof data.welcomeText === "string") {
        remoteWelcomeText = data.welcomeText;
      }
    }
  } catch (error) {
    console.warn("Impossible de charger consignes.json à jour, repli sur la config locale/par défaut.", error);
  }

  workerUrl = uploadEndpointOverride || config.workerUrl;
  updateTargetUrl(config.targetUrl);
  renderTasks(config.tasks);
  welcomeText.textContent = "";
  welcomeText.style.whiteSpace = "pre-line";
  welcomeText.textContent = config.welcomeText;
  if (!isWidgetMode && typeof welcomeDialog.showModal === "function") {
    if (!welcomeDialog.open) {
      welcomeDialog.showModal();
    }
  }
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
  welcomeText.textContent = config.welcomeText;
});

widgetOpenSiteButton.addEventListener("click", openTargetSite);
previewHelpButton.addEventListener("click", () => {
  previewHelpDialog.showModal();
});
previewHelpCloseButton.addEventListener("click", () => {
  previewHelpDialog.close();
});

openWidgetButton.addEventListener("click", () => {
  if (widgetWindow && !widgetWindow.closed) {
    widgetWindow.focus();
    return;
  }

  const widgetUrl = new URL(window.location.href);
  widgetUrl.searchParams.set("view", "widget");
  widgetWindow = window.open(
    widgetUrl.href,
    "_blank",
    "popup=yes,width=420,height=760,resizable=yes,scrollbars=yes",
  );
  if (!widgetWindow) {
    showError("Le navigateur a bloqué l’ouverture de la fenêtre flottante.");
    return;
  }

  if (collapseButton.getAttribute("aria-expanded") === "true") {
    toggleRecorderCollapse();
  }
  appShell.classList.add("is-widget-open");
  syncWidgetState();
  widgetWindowPollInterval = window.setInterval(checkWidgetWindow, 300);
});

focusWidgetButton.addEventListener("click", () => {
  if (widgetWindow && !widgetWindow.closed) {
    widgetWindow.focus();
  } else {
    checkWidgetWindow();
  }
});

closeWidgetButton.addEventListener("click", () => {
  if (widgetWindow && !widgetWindow.closed) {
    widgetWindow.close();
  } else {
    checkWidgetWindow();
  }
});

window.addEventListener("message", (event) => {
  if (isWidgetMode) {
    if (
      event.origin === window.location.origin &&
      event.source === window.opener &&
      event.data?.type === "widget-state"
    ) {
      renderWidgetState(event.data);
    }
    return;
  }

  handleWidgetMessage(event);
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

async function refreshMicrophoneDevices(requestPermission = false) {
  let temporaryStream;
  try {
    if (!navigator.mediaDevices?.enumerateDevices) {
      throw new Error("La liste des microphones n’est pas prise en charge.");
    }
    if (requestPermission) {
      if (!navigator.mediaDevices.getUserMedia) {
        throw new Error("La détection des microphones n’est pas prise en charge.");
      }
      temporaryStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }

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

    discoverMicrophonesButton.hidden =
      audioInputs.length > 0 && audioInputs.every((device) => device.label);
  } catch (error) {
    discoverMicrophonesButton.hidden = false;
    showError(`Impossible de charger la liste des microphones : ${error.message}`);
  } finally {
    temporaryStream?.getTracks().forEach((track) => track.stop());
    updateWelcomeAccess();
  }
}

async function discoverMicrophones() {
  isDiscoveringMicrophones = true;
  clearError();
  updateRecordingControls();
  try {
    await refreshMicrophoneDevices(true);
  } finally {
    isDiscoveringMicrophones = false;
    updateRecordingControls();
  }
}

function updateRecordingControls() {
  const isRecording = mediaRecorder?.state === "recording";
  const isMissingTesterName = !testerNameInput.value.trim();
  const areCaptureControlsLocked =
    isPreparing || isRecording || isStopping;
  microphoneCard.hidden = false;
  microphoneChoiceField.hidden = hasStartedRecordingSession;
  microphoneSelect.disabled = areCaptureControlsLocked || hasStartedRecordingSession;
  discoverMicrophonesButton.disabled =
    areCaptureControlsLocked || isDiscoveringMicrophones || hasStartedRecordingSession;
  microphoneStatus.textContent =
    microphoneSelect.selectedOptions[0]?.textContent.trim() || "Microphone";
  testerNameInput.disabled = areCaptureControlsLocked || Boolean(sessionId);
  recordButton.disabled =
    isPreparing ||
    isStopping ||
    (!isRecording && (isMissingTesterName || !microphoneSelect.value));
  recordButtonLabel.textContent = isPreparing
    ? "Préparation écran + micro…"
    : isRecording
      ? "Arrêter l’enregistrement"
      : sessionId && hasStartedRecordingSession
        ? "Reprendre l’enregistrement"
        : "Lancer l’enregistrement";
  recordButton.classList.toggle(
    "is-name-required",
    !isRecording && isMissingTesterName,
  );
  syncWidgetState();
}

function updateWelcomeAccess() {
  const hasTesterName = Boolean(testerNameInput.value.trim());
  const hasMicrophone = Boolean(microphoneSelect.value);
  welcomeAccessButton.disabled = !hasTesterName || !hasMicrophone;
  updateRecordingControls();
}

welcomeAccessButton.addEventListener("click", () => {
  if (welcomeAccessButton.disabled) {
    return;
  }
  welcomeDialog.close();
  clearTesterNameError();
});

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
  updateCollapsedRecordingStatus();
  syncWidgetState();
}

function updateCollapsedRecordingStatus() {
  const timer = timerOutput.textContent;
  const meterWidth = meterFill.style.width || "0%";
  const meterLevel = levelMeter.getAttribute("aria-valuenow") || "0";
  collapsedRecordingTimes.forEach((element) => {
    element.textContent = timer;
  });
  collapsedRecordingMeterFills.forEach((element) => {
    element.style.width = meterWidth;
  });
  collapsedRecordingMeters.forEach((element) => {
    element.setAttribute("aria-valuenow", meterLevel);
  });
}

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
  syncWidgetState();
}

function clearError() {
  errorMessage.textContent = "";
  errorMessage.hidden = true;
  syncWidgetState();
}

function stopMeterUpdates() {
  if (meterInterval) {
    window.clearInterval(meterInterval);
    meterInterval = undefined;
  }
}

function resetMeterDisplay() {
  meterFill.style.width = "0%";
  levelMeter.setAttribute("aria-valuenow", "0");
  updateCollapsedRecordingStatus();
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
  releaseMicrophoneCapture();
  resetMeterDisplay();
}

function releaseMicrophoneCapture() {
  microphoneStream?.getTracks().forEach((track) => {
    if (track.readyState !== "ended") {
      track.stop();
    }
  });
  microphoneStream = undefined;
  releaseAudioProcessingResources();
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

  const normalizedLevel = Math.min(1, smoothedMicrophoneLevel / 0.08);
  const levelPercent = Math.round(Math.sqrt(normalizedLevel) * 100);
  meterFill.style.width = `${levelPercent}%`;
  levelMeter.setAttribute("aria-valuenow", String(levelPercent));
  updateCollapsedRecordingStatus();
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

async function uploadChunk(chunk, mode = "cors") {
  const formData = new FormData();
  formData.append("file", chunk.blob, chunk.partFilename);
  formData.append("filename", `${sessionBaseFilename}.webm`);
  formData.append("partFilename", chunk.partFilename);
  formData.append("testerName", activeTesterName);
  formData.append("timestamp", sessionTimestamp);
  formData.append("sessionId", sessionId);
  formData.append("chunkIndex", String(chunk.chunkIndex));
  formData.append("isFinal", String(chunk.isFinal));

  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(),
    uploadTimeoutMilliseconds,
  );

  let response;
  try {
    response = await fetch(workerUrl, {
      method: "POST",
      body: formData,
      signal: controller.signal,
      mode,
    });
  } finally {
    window.clearTimeout(timeout);
  }

  if (response.type === "opaque") {
    return false;
  }

  if (!response.ok) {
    const error = new Error(`Le Worker a répondu avec le statut ${response.status}.`);
    error.status = response.status;
    throw error;
  }

  return true;
}

function enqueueUploadChunk(chunk) {
  if (queuedUploadChunkIndexes.has(chunk.chunkIndex)) {
    return;
  }

  queuedUploadChunkIndexes.add(chunk.chunkIndex);
  uploadQueue = uploadQueue
    .catch(() => undefined)
    .then(async () => {
      let lastError;
      activeUploadChunkIndexes.add(chunk.chunkIndex);
      try {
        for (let attempt = 1; attempt <= uploadAttemptCount; attempt += 1) {
          const chunkAttemptStartedAt = Date.now();
          try {
            if (await uploadChunk(chunk)) {
              return;
            }
          } catch (error) {
            lastError = error;
            const elapsedMs = Date.now() - chunkAttemptStartedAt;
            const isAbort = error?.name === "AbortError";
            const isNetworkError =
              isAbort ||
              error?.name === "TypeError" ||
              error?.message === "Failed to fetch";

            if (isNetworkError) {
              const networkDetails = {
                url: workerUrl,
                sessionId,
                chunkIndex: chunk.chunkIndex,
                partFilename: chunk.partFilename,
                sizeBytes: chunk.blob.size,
                attempt,
                elapsedMs,
                online: navigator.onLine,
                errorName: error?.name,
                errorMessage: error?.message || String(error),
              };
              const logPayload = {
                ...networkDetails,
                interpretation: isAbort
                  ? "La requête a été annulée côté client (timeout ou abort()) ; vérifiez les logs Worker et Drive."
                  : "Erreur réseau ou coupure pendant l’envoi ; la requête a pu être reçue ou non par le Worker.",
              };

              if (isAbort) {
                console.warn("Envoi d’un morceau WebM interrompu (AbortError).", logPayload);
              } else {
                console.error("Erreur réseau pendant l’envoi d’un morceau WebM.", logPayload);
              }

              try {
                const fallbackConfirmed = await uploadChunk(chunk, "no-cors");
                if (!fallbackConfirmed) {
                  console.warn("Réponse opaque du Worker après envoi de secours.", {
                    ...networkDetails,
                    fallbackMode: "no-cors",
                    interpretation:
                      "Le navigateur a reçu une réponse, mais CORS en masque le statut. Le Worker déduplique les morceaux par nom; aucun autre renvoi automatique ne sera fait.",
                  });
                  return;
                }
              } catch (fallbackError) {
                console.error("Échec de l’envoi de secours no-cors.", {
                  ...networkDetails,
                  fallbackMode: "no-cors",
                  fallbackErrorName: fallbackError?.name,
                  fallbackErrorMessage:
                    fallbackError?.message || String(fallbackError),
                  interpretation:
                    "Nouvelle tentative prévue si d’autres essais restent disponibles.",
                });
              }
            } else {
              console.error("Échec HTTP ou erreur d’envoi d’un morceau WebM.", {
                url: workerUrl,
                sessionId,
                chunkIndex: chunk.chunkIndex,
                partFilename: chunk.partFilename,
                sizeBytes: chunk.blob.size,
                attempt,
                elapsedMs,
                httpStatus: error?.status,
                errorName: error?.name,
                errorMessage: error?.message || String(error),
              });
            }

            if (attempt < uploadAttemptCount) {
              const retryDelayMilliseconds = 2_000 * 2 ** (attempt - 1);
              await new Promise((resolve) => {
                window.setTimeout(resolve, retryDelayMilliseconds);
              });
            }
          }
        }

        console.error("Échec définitif d’envoi d’un morceau WebM.", {
          url: workerUrl,
          sessionId,
          chunkIndex: chunk.chunkIndex,
          partFilename: chunk.partFilename,
          sizeBytes: chunk.blob.size,
          httpStatus: lastError?.status,
          errorMessage: lastError?.message || String(lastError),
          error: lastError,
          errorStack: lastError?.stack,
        });
        showError(
          `Échec définitif du fichier ${chunk.partFilename} après ${uploadAttemptCount} tentatives. ${lastError?.message || "Erreur réseau."}`,
        );
      } finally {
        activeUploadChunkIndexes.delete(chunk.chunkIndex);
        queuedUploadChunkIndexes.delete(chunk.chunkIndex);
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

function clearRecorderRotationTimer() {
  if (recorderRotationTimer !== undefined) {
    window.clearTimeout(recorderRotationTimer);
    recorderRotationTimer = undefined;
  }
}

function scheduleRecorderRotation(delay = chunkIntervalMilliseconds) {
  clearRecorderRotationTimer();
  if (!isStopping && mediaRecorder?.state === "recording") {
    recorderRotationTimer = window.setTimeout(rotateRecorder, delay);
  }
}

function finishRecordingAfterRecorderError(error) {
  if (isStopping) {
    return;
  }

  clearRecorderRotationTimer();
  isRotatingRecorder = false;
  isStopping = true;
  finalStopStatus = "Enregistrement interrompu";
  const segmentElapsedSeconds = Math.max(
    0,
    Math.floor((Date.now() - recordingStartedAt) / 1000),
  );
  stopTimer();
  totalRecordedSeconds += segmentElapsedSeconds;
  setElapsedTime(totalRecordedSeconds);
  setRecordingState(false);
  showError(`L’enregistrement a échoué : ${error.message}`);
  void handleRecorderStop(recordedChunkCount);
}

function startRecorderSegment() {
  const activeRecorder = createWebmRecorder(recordingStream);
  mediaRecorder = activeRecorder;

  activeRecorder.addEventListener("dataavailable", (event) => {
    if (!event.data || event.data.size === 0) {
      return;
    }

    recordedChunkCount += 1;
    const currentIndex = nextChunkIndex++;
    const partFilename =
      `${sessionBaseFilename}_part-${String(currentIndex).padStart(4, "0")}.webm`;
    enqueueUploadChunk({
      blob: event.data,
      chunkIndex: currentIndex,
      partFilename,
      isFinal: isStopping,
    });
  });

  activeRecorder.addEventListener(
    "stop",
    () => {
      clearRecorderRotationTimer();
      if (isStopping || isPageLeaving) {
        isRotatingRecorder = false;
        void handleRecorderStop(recordedChunkCount);
        return;
      }

      if (!isRotatingRecorder) {
        finishRecordingAfterRecorderError(
          new Error("L’enregistreur s’est arrêté de manière inattendue."),
        );
        return;
      }

      isRotatingRecorder = false;
      try {
        startRecorderSegment();
      } catch (error) {
        finishRecordingAfterRecorderError(error);
      }
    },
    { once: true },
  );

  activeRecorder.addEventListener(
    "error",
    (event) => {
      const detail = event.error?.message || "Erreur inconnue";
      showError(`L’enregistrement a échoué : ${detail}`);
      if (activeRecorder.state === "recording" || isRotatingRecorder) {
        stopRecording("Enregistrement interrompu");
      } else {
        finishRecordingAfterRecorderError(new Error(detail));
      }
    },
    { once: true },
  );

  activeRecorder.start();
  scheduleRecorderRotation();
}

function rotateRecorder() {
  recorderRotationTimer = undefined;
  if (isStopping || !mediaRecorder || mediaRecorder.state !== "recording") {
    return;
  }

  isRotatingRecorder = true;
  try {
    mediaRecorder.stop();
  } catch (error) {
    isRotatingRecorder = false;
    showError(`Impossible de finaliser le morceau WebM : ${error.message}`);
    scheduleRecorderRotation(1_000);
  }
}

async function handleRecorderStop(recordedChunkCount) {
  const stopStatus = finalStopStatus;
  const errors = [];

  try {
    if (isPageLeaving) {
      releaseCaptureResources();
    } else if (!isRotatingRecorder) {
      stopMeterUpdates();
      resetMeterDisplay();
      if (!hasActiveDisplayCapture()) {
        clearDisplayCapture();
      }
      releaseMicrophoneCapture();
    }
  } catch (error) {
    errors.push(`Impossible de libérer les ressources de capture : ${error.message}`);
  }

  if (recordedChunkCount === 0) {
    errors.push("Aucune vidéo n’a été enregistrée.");
  }

  clearRecorderRotationTimer();
  isRotatingRecorder = false;
  await uploadQueue;
  mediaRecorder = undefined;
  isStopping = false;
  updateRecordingControls();
  timerStatus.hidden = false;
  timerStatus.textContent = stopStatus;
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
  if (isPreparing || isStopping) {
    return;
  }
  if (!microphoneSelect.value) {
    microphoneSelect.focus();
    return;
  }

  const isNewSession = !sessionId;
  clearError();
  activeTesterName = testerName;
  isPreparing = true;
  if (isNewSession) {
    nextChunkIndex = 0;
    recordedChunkCount = 0;
    totalRecordedSeconds = 0;
    uploadQueue = Promise.resolve();
    queuedUploadChunkIndexes.clear();
    activeUploadChunkIndexes.clear();
    hasStartedRecordingSession = false;
    sessionId = undefined;
    sessionTimestamp = undefined;
    sessionBaseFilename = undefined;
    sessionTesterName = undefined;
  }
  recordButton.disabled = true;
  testerNameInput.disabled = true;
  recordButtonLabel.textContent = "Préparation écran + micro…";
  updateRecordingControls();

  try {
    const displayMediaDevices = navigator.mediaDevices;
    if (
      !displayMediaDevices?.getDisplayMedia ||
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
     * monitorTypeSurfaces: "include" | "exclude"
     * }} */
    const displayOptions = {
      video: {
        frameRate: { ideal: 24, max: 30 },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: true,
      selfBrowserSurface: "include",
      monitorTypeSurfaces: "include",
    };

    if (!hasActiveDisplayCapture()) {
      const newScreenStream = await displayMediaDevices.getDisplayMedia(displayOptions);
      const newScreenVideoTrack = newScreenStream.getVideoTracks()[0];
      if (!newScreenVideoTrack) {
        newScreenStream.getTracks().forEach((track) => track.stop());
        throw new Error("Aucune piste vidéo n’a été fournie par le partage d’écran.");
      }
      clearDisplayCapture();
      screenStream = newScreenStream;
      screenVideoTrack = newScreenVideoTrack;
    }

    if (!hasActiveMicrophoneCapture()) {
      microphoneStream?.getTracks().forEach((track) => track.stop());
      releaseAudioProcessingResources();
      microphoneStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: microphoneSelect.value },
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

    const displayAudioTracks = screenStream.getAudioTracks().filter(hasLiveTrack);
    recordingStream = new MediaStream([
      screenVideoTrack,
      processedMicrophoneTrack,
      ...displayAudioTracks,
    ]);
    startRecorderSegment();
    hasStartedRecordingSession = true;
    setRecordingState(true);
    startTimer();
    meterInterval = window.setInterval(updateMeter, 50);

    if (screenVideoTrack && screenShareEndedHandler) {
      screenVideoTrack.removeEventListener("ended", screenShareEndedHandler);
    }
    screenShareEndedHandler = () => {
      if (mediaRecorder?.state === "recording" || isRotatingRecorder) {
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
    isStopping = false;
    isRotatingRecorder = false;
    clearRecorderRotationTimer();
    if (isNewSession) {
      nextChunkIndex = 0;
      recordedChunkCount = 0;
      totalRecordedSeconds = 0;
      uploadQueue = Promise.resolve();
      queuedUploadChunkIndexes.clear();
      activeUploadChunkIndexes.clear();
      sessionId = undefined;
      sessionTimestamp = undefined;
      sessionBaseFilename = undefined;
      sessionTesterName = undefined;
      activeTesterName = "";
      setElapsedTime(0);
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
  const activeRecorder = mediaRecorder;
  if (
    isStopping ||
    !activeRecorder ||
    (activeRecorder.state !== "recording" && !isRotatingRecorder)
  ) {
    return;
  }

  isStopping = true;
  finalStopStatus = status;
  clearRecorderRotationTimer();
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
    if (activeRecorder.state === "recording") {
      activeRecorder.stop();
    }
  } catch (error) {
    isStopping = false;
    isRotatingRecorder = false;
    setRecordingState(true);
    startTimer();
    scheduleRecorderRotation();
    showError(`Impossible d’arrêter l’enregistrement : ${error.message}`);
    updateRecordingControls();
  }
}

recordButton.addEventListener("click", () => {
  if (isWidgetMode) {
    postWidgetMessage({
      type: "widget-command",
      command: "toggle-recording",
      testerName: testerNameInput.value,
      microphoneId: microphoneSelect.value,
    });
    return;
  }

  if (mediaRecorder?.state === "recording" || isRotatingRecorder) {
    stopRecording();
  } else {
    void startRecording();
  }
});

testerNameInput.addEventListener("input", () => {
  if (testerNameInput.value.trim()) {
    clearTesterNameError();
  }
  if (isWidgetMode) {
    postWidgetMessage({
      type: "widget-command",
      command: "update-inputs",
      testerName: testerNameInput.value,
      microphoneId: microphoneSelect.value,
    });
    return;
  }
  updateWelcomeAccess();
});

microphoneSelect.addEventListener("change", () => {
  clearError();
  if (isWidgetMode) {
    postWidgetMessage({
      type: "widget-command",
      command: "update-inputs",
      testerName: testerNameInput.value,
      microphoneId: microphoneSelect.value,
    });
    return;
  }
  updateWelcomeAccess();
});

discoverMicrophonesButton.addEventListener("click", () => {
  if (isWidgetMode) {
    postWidgetMessage({
      type: "widget-command",
      command: "discover-microphones",
    });
    return;
  }
  void discoverMicrophones();
});

function toggleRecorderCollapse() {
  if (isWidgetMode) {
    return;
  }

  const isExpanded = collapseButton.getAttribute("aria-expanded") === "true";
  const nextExpanded = !isExpanded;
  for (const button of [collapseButton, widgetNoticeCollapseButton]) {
    button.setAttribute("aria-expanded", String(nextExpanded));
    button.querySelector(".collapse-label").textContent = nextExpanded
      ? "Replier"
      : "Déplier";
  }
  recorder.classList.toggle("is-collapsed", !nextExpanded);
  appShell.classList.toggle("is-recorder-collapsed", !nextExpanded);
}

if (!isWidgetMode) {
  collapseButton.addEventListener("click", toggleRecorderCollapse);
  widgetNoticeCollapseButton.addEventListener("click", toggleRecorderCollapse);
}

if (isWidgetMode) {
  if (window.opener && !window.opener.closed) {
    postWidgetMessage({ type: "widget-ready" });
  } else {
    showError("Ouvrez cette fenêtre depuis l’interface principale.");
    recordButton.disabled = true;
  }
} else {
  updateRecordingControls();
  void refreshMicrophoneDevices();
  navigator.mediaDevices?.addEventListener("devicechange", () => {
    if (!hasStartedRecordingSession) {
      void refreshMicrophoneDevices();
    }
  });
}

window.addEventListener("pagehide", () => {
  isPageLeaving = true;
  if (mediaRecorder?.state === "recording" || isRotatingRecorder || isStopping) {
    stopRecording("Enregistrement terminé");
  } else {
    clearRecorderRotationTimer();
    stopTimer();
    releaseCaptureResources();
  }
});

window.addEventListener("pageshow", () => {
  isPageLeaving = false;
  if (!isWidgetMode) {
    updateRecordingControls();
  }
});

if (isWidgetMode) {
  window.addEventListener("beforeunload", () => {
    postWidgetMessage({ type: "widget-closing" });
  });
}