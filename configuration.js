export const defaultTargetUrl = "https://france-donnees.com/";
export const defaultWorkerUrl = "https://testingtool.maxime-lefeuvre.workers.dev/";
export const configurationStorageKey = "testingtool.configuration.v1";
export const defaultWelcomeText =
  "Vous êtes sur le point de participer au test de la plateforme ARCHIMED. Merci de votre aide !\n\nPendant la durée de ce test, votre écran sera capturé en vidéo. Nous vous demandons aussi d’activer votre micro afin de répondre aux consignes, et commenter votre expérience à voix haute.\n\nPour commencer, veuillez renseigner votre nom et choisir un micro.";

export function validateHttpUrl(value, name) {
  if (typeof value !== "string") {
    throw new Error(`La propriété ${name} doit être une URL.`);
  }

  const parsedUrl = new URL(value);
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error(`L’URL ${name} doit utiliser HTTP ou HTTPS.`);
  }
  return parsedUrl.href;
}

function validateConfiguration(config, fallback) {
  if (!Array.isArray(config.tasks) || config.tasks.some((task) => typeof task !== "string")) {
    throw new Error("La propriété tasks doit être un tableau de chaînes de caractères.");
  }

  return {
    ...fallback,
    ...config,
    welcomeText:
      typeof config.welcomeText === "string" && config.welcomeText.trim()
        ? config.welcomeText.trim()
        : fallback.welcomeText,
    targetUrl: validateHttpUrl(config.targetUrl, "targetUrl"),
    workerUrl:
      config.workerUrl === undefined
        ? fallback.workerUrl
        : validateHttpUrl(config.workerUrl, "workerUrl"),
    tasks: config.tasks.map((task) => task.trim()).filter(Boolean),
  };
}

export async function loadConfiguration() {
  let config = {
    targetUrl: defaultTargetUrl,
    workerUrl: defaultWorkerUrl,
    welcomeText: defaultWelcomeText,
    tasks: [],
  };
  let warning = "";
  let loadedFromRemote = false;

  try {
    const configUrl = new URL("./public/config.json", document.baseURI);
    const response = await fetch(configUrl, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Le serveur a répondu avec le statut ${response.status}.`);
    }

    config = validateConfiguration(await response.json(), config);
    loadedFromRemote = true;
  } catch (error) {
    console.warn(
      "Impossible de charger public/config.json ; utilisation des valeurs par défaut.",
      error,
    );
  }

  if (!loadedFromRemote) {
    try {
      const savedConfig = localStorage.getItem(configurationStorageKey);
      if (savedConfig !== null) {
        config = validateConfiguration(JSON.parse(savedConfig), config);
      }
    } catch (error) {
      warning = `Configuration locale ignorée : ${error.message || "format invalide"}`;
      console.error(warning, error);
    }
  }

  return { config, warning };
}

export function saveConfiguration(config) {
  localStorage.setItem(configurationStorageKey, JSON.stringify(config));
}
