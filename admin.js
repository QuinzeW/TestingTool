import { assembleWebmParts } from "./assembler.js";
import {
  loadConfiguration,
  saveConfiguration,
  validateHttpUrl,
} from "./configuration.js";

const adminPin = import.meta.env?.VITE_BACKOFFICE_PIN || "5AhxiiQ#it4?KfPG";
const pinForm = document.querySelector("#admin-pin-form");
const pinInput = document.querySelector("#admin-pin");
const pinStatus = document.querySelector("#pin-status");
const adminContent = document.querySelector("#admin-content");
const configStatus = document.querySelector("#config-status");
const targetUrlForm = document.querySelector("#target-url-form");
const targetUrlInput = document.querySelector("#target-url");
const exportConfigButton = document.querySelector("#export-config");
const welcomeTextInput = document.querySelector("#welcome-text-input");
const taskList = document.querySelector("#admin-task-list");
const addTaskForm = document.querySelector("#add-task-form");
const newTaskInput = document.querySelector("#new-task");
const webmFilesInput = document.querySelector("#webm-files");
const webmFolderInput = document.querySelector("#webm-folder");
const sessionNameInput = document.querySelector("#session-name");
const assemblyFileList = document.querySelector("#assembly-file-list");
const fileCount = document.querySelector("#file-count");
const assembleButton = document.querySelector("#assemble-button");
const assemblyProgress = document.querySelector("#assembly-progress");
const assemblyStatus = document.querySelector("#assembly-status");
const assemblyLogDetails = document.querySelector("#assembly-log-details");
const assemblyLog = document.querySelector("#assembly-log");

let applicationConfig;
/** @type {File[]} */
let selectedWebmFiles = [];

function normalizeSessionName(value) {
  return value
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^\p{L}\p{N}_.-]+/gu, "_")
    .replace(/_+/g, "_")
    .replace(/^[-_.]+|[-_.]+$/g, "");
}

function setMessage(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("is-error", isError);
}

function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.position = "fixed";
  link.style.left = "-9999px";
  link.setAttribute("aria-hidden", "true");
  document.body.append(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 30_000);
}

function persistConfiguration(message) {
  try {
    saveConfiguration(applicationConfig);
    setMessage(configStatus, message);
  } catch (error) {
    setMessage(configStatus, `Impossible d’enregistrer la configuration : ${error.message}`, true);
  }
}

function renderTasks() {
  taskList.replaceChildren();

  if (applicationConfig.tasks.length === 0) {
    const emptyItem = document.createElement("li");
    emptyItem.className = "empty-task";
    emptyItem.textContent = "Aucune consigne configurée.";
    taskList.append(emptyItem);
    return;
  }

  applicationConfig.tasks.forEach((task, index) => {
    const item = document.createElement("li");
    const input = document.createElement("textarea");
    const moveUpButton = document.createElement("button");
    const moveDownButton = document.createElement("button");
    const deleteButton = document.createElement("button");

    item.className = "admin-task-row";
    input.rows = 10;
    input.maxLength = 1500;
    input.value = task;
    input.required = true;
    input.setAttribute("aria-label", `Consigne ${index + 1}`);
    const saveTask = () => {
      const updatedTask = input.value.trim();
      if (!updatedTask) {
        input.value = task;
        setMessage(configStatus, "Une consigne ne peut pas être vide.", true);
        return;
      }

      applicationConfig.tasks[index] = updatedTask;
      persistConfiguration("Consigne enregistrée.");
    };
    input.addEventListener("change", saveTask);
    input.addEventListener("blur", saveTask);

    moveUpButton.type = "button";
    moveUpButton.textContent = "↑";
    moveUpButton.setAttribute("aria-label", `Monter la consigne ${index + 1}`);
    moveUpButton.dataset.action = "up";
    moveUpButton.dataset.index = String(index);
    moveUpButton.disabled = index === 0;

    moveDownButton.type = "button";
    moveDownButton.textContent = "↓";
    moveDownButton.setAttribute("aria-label", `Descendre la consigne ${index + 1}`);
    moveDownButton.dataset.action = "down";
    moveDownButton.dataset.index = String(index);
    moveDownButton.disabled = index === applicationConfig.tasks.length - 1;

    deleteButton.type = "button";
    deleteButton.textContent = "×";
    deleteButton.title = "Supprimer";
    deleteButton.className = "task-delete";
    deleteButton.setAttribute("aria-label", `Supprimer la consigne ${index + 1}`);
    deleteButton.dataset.action = "delete";
    deleteButton.dataset.index = String(index);

    item.append(input, moveUpButton, moveDownButton, deleteButton);
    taskList.append(item);
  });
}

function renderAssemblyFiles() {
  assemblyFileList.replaceChildren();
  selectedWebmFiles.forEach((file) => {
    const item = document.createElement("li");
    item.textContent = file.webkitRelativePath || file.name;
    assemblyFileList.append(item);
  });

  fileCount.textContent = String(selectedWebmFiles.length);
  const sessionNames = new Set(
    selectedWebmFiles
      .map((file) => file.name.match(/^(.+)_part-\d+\.webm$/i)?.[1])
      .filter(Boolean),
  );
  const hasConflictingSessions = sessionNames.size > 1;
  const sessionName = normalizeSessionName(sessionNameInput.value);
  assembleButton.disabled =
    selectedWebmFiles.length === 0 || hasConflictingSessions || !sessionName;

  if (selectedWebmFiles.length === 0) {
    setMessage(assemblyStatus, "Sélectionnez au moins un fichier WebM.", true);
  } else if (hasConflictingSessions) {
    setMessage(assemblyStatus, "Sélectionnez uniquement les morceaux d’une même session.", true);
  } else if (!sessionName) {
    setMessage(
      assemblyStatus,
      "Saisissez le nom du testeur et l’horodatage pour nommer le fichier MP4.",
      true,
    );
  } else {
    const count = selectedWebmFiles.length;
    setMessage(
      assemblyStatus,
      `${count} fichier${count > 1 ? "s" : ""} WebM prêt${count > 1 ? "s" : ""}.`,
    );
  }
}

function handleWebmSelection(input, otherInput) {
  selectedWebmFiles = [...input.files]
    .filter((file) => /\.webm$/i.test(file.name))
    .sort((first, second) =>
      first.name.localeCompare(second.name, undefined, {
        numeric: true,
        sensitivity: "base",
      }),
    );
  otherInput.value = "";
  sessionNameInput.value = "";
  const sessionNames = new Set(
    selectedWebmFiles
      .map((file) => file.name.match(/^(.+)_part-\d+\.webm$/i)?.[1])
      .filter(Boolean),
  );
  if (sessionNames.size === 1) {
    sessionNameInput.value = [...sessionNames][0];
  } else if (sessionNames.size === 0) {
    const folderNames = new Set(
      selectedWebmFiles
        .map((file) => file.webkitRelativePath.split("/")[0])
        .filter(Boolean),
    );
    if (folderNames.size === 1) {
      sessionNameInput.value = [...folderNames][0];
    } else if (selectedWebmFiles.length === 1) {
      sessionNameInput.value = selectedWebmFiles[0].name.replace(/\.webm$/i, "");
    }
  }
  renderAssemblyFiles();
}

async function initialize() {
  const { config, warning } = await loadConfiguration();
  applicationConfig = config;
  targetUrlInput.value = config.targetUrl;
  welcomeTextInput.value = config.welcomeText;
  renderTasks();
  if (warning) {
    setMessage(configStatus, warning, true);
  }
}

pinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (pinInput.value !== adminPin) {
    setMessage(pinStatus, "Code d’accès incorrect.", true);
    pinInput.select();
    return;
  }

  setMessage(pinStatus, "");
  pinForm.hidden = true;
  adminContent.hidden = false;
});

targetUrlForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const enteredUrl = targetUrlInput.value.trim();
  if (!/^https?:\/\//i.test(enteredUrl)) {
    setMessage(configStatus, "L’URL doit commencer par http:// ou https://.", true);
    targetUrlInput.focus();
    return;
  }

  try {
    applicationConfig.targetUrl = validateHttpUrl(enteredUrl, "targetUrl");
  } catch (error) {
    setMessage(configStatus, error.message, true);
    targetUrlInput.focus();
    return;
  }

  persistConfiguration("URL enregistrée dans ce navigateur.");
});

let welcomeTextSaveTimer;
welcomeTextInput.addEventListener("input", () => {
  const welcomeText = welcomeTextInput.value.trim();
  if (!welcomeText) {
    return;
  }
  window.clearTimeout(welcomeTextSaveTimer);
  welcomeTextSaveTimer = window.setTimeout(() => {
    applicationConfig.welcomeText = welcomeText;
    persistConfiguration("Message de bienvenue enregistré.");
  }, 300);
});

exportConfigButton.addEventListener("click", () => {
  let targetUrl;
  try {
    targetUrl = validateHttpUrl(targetUrlInput.value.trim(), "targetUrl");
  } catch (error) {
    setMessage(configStatus, error.message, true);
    targetUrlInput.focus();
    return;
  }

  const welcomeText = welcomeTextInput.value.trim();
  if (!welcomeText) {
    setMessage(configStatus, "Le message de bienvenue ne peut pas être vide.", true);
    welcomeTextInput.focus();
    return;
  }

  const taskInputs = [...taskList.querySelectorAll("textarea")];
  const tasks = taskInputs.map((input) => input.value.trim());
  const emptyTaskIndex = tasks.findIndex((task) => !task);
  if (emptyTaskIndex !== -1) {
    setMessage(configStatus, "Une consigne ne peut pas être vide.", true);
    taskInputs[emptyTaskIndex].focus();
    return;
  }

  const exportedConfig = {
    ...applicationConfig,
    targetUrl,
    welcomeText,
    tasks,
  };
  downloadFile(
    new Blob([`${JSON.stringify(exportedConfig, null, 2)}\n`], {
      type: "application/json",
    }),
    "config.json",
  );
  setMessage(configStatus, "Fichier config.json téléchargé.");
});

taskList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) {
    return;
  }

  const index = Number(button.dataset.index);
  if (!Number.isInteger(index) || index < 0 || index >= applicationConfig.tasks.length) {
    return;
  }

  if (button.dataset.action === "delete") {
    applicationConfig.tasks.splice(index, 1);
  } else {
    const targetIndex = button.dataset.action === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= applicationConfig.tasks.length) {
      return;
    }
    [applicationConfig.tasks[index], applicationConfig.tasks[targetIndex]] = [
      applicationConfig.tasks[targetIndex],
      applicationConfig.tasks[index],
    ];
  }

  renderTasks();
  persistConfiguration("Consignes enregistrées.");
});

addTaskForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const newTask = newTaskInput.value.trim();
  if (!newTask) {
    setMessage(configStatus, "Saisissez le texte de la consigne.", true);
    newTaskInput.focus();
    return;
  }

  applicationConfig.tasks.push(newTask);
  renderTasks();
  newTaskInput.value = "";
  persistConfiguration("Consigne ajoutée et enregistrée.");
});

webmFilesInput.addEventListener("change", () => {
  handleWebmSelection(webmFilesInput, webmFolderInput);
});

webmFolderInput.addEventListener("change", () => {
  handleWebmSelection(webmFolderInput, webmFilesInput);
});

sessionNameInput.addEventListener("input", renderAssemblyFiles);

assembleButton.addEventListener("click", async () => {
  const sessionName = normalizeSessionName(sessionNameInput.value);
  if (selectedWebmFiles.length === 0 || !sessionName) {
    return;
  }

  assembleButton.disabled = true;
  webmFilesInput.disabled = true;
  webmFolderInput.disabled = true;
  assemblyProgress.hidden = false;
  assemblyProgress.value = 0;
  assemblyLog.textContent = "";
  assemblyLogDetails.hidden = false;
  assemblyLogDetails.open = true;
  setMessage(assemblyStatus, "Préparation de la conversion MP4 H.264…");

  try {
    const { blob: assembledVideo, skippedSegments } = await assembleWebmParts(selectedWebmFiles, {
      outputFilename: `${sessionName}.mp4`,
      onProgress: (progress) => {
        assemblyProgress.value = progress;
      },
      onLog: (message) => {
        console.info(`[FFmpeg] ${message}`);
        assemblyLog.textContent += `${message}\n`;
        assemblyLog.scrollTop = assemblyLog.scrollHeight;
      },
      onStatus: (status) => {
        setMessage(assemblyStatus, status);
      },
    });
    assemblyProgress.value = 1;
    downloadFile(assembledVideo, `${sessionName}.mp4`);
    setMessage(
      assemblyStatus,
      skippedSegments.length > 0
        ? `Assemblage terminé avec ${skippedSegments.length} morceau${skippedSegments.length > 1 ? "s" : ""} ignoré${skippedSegments.length > 1 ? "s" : ""}. Consultez les journaux. Le téléchargement du MP4 H.264 a démarré.`
        : "Encodage terminé. Le téléchargement du MP4 H.264 a démarré.",
    );
  } catch (error) {
    console.error("Échec de la conversion des fichiers WebM en MP4.", error);
    setMessage(
      assemblyStatus,
      `Échec de la conversion ou de l’assemblage : ${error.message || "erreur inconnue"}`,
      true,
    );
  } finally {
    assembleButton.disabled = selectedWebmFiles.length === 0;
    webmFilesInput.disabled = false;
    webmFolderInput.disabled = false;
  }
});

void initialize();
