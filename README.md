# TestingTool

Interface de test avec capture locale de l’écran et du microphone, réalisée sans
dépendance de build. L’URL du site testé se configure dans `public/config.json`.
Le microphone est capturé en mono avec les traitements automatiques du navigateur
désactivés. Un gain adaptatif plafonné et une compression légère sont appliqués
via Web Audio ; la jauge affiche le niveau après traitement.
Les consignes, le nom du testeur et l’envoi des enregistrements se configurent
également depuis le widget.

`public/config.json` accepte `targetUrl`, `workerUrl` et `tasks` (un tableau de
chaînes). Le testeur doit saisir son nom avant de démarrer. L’enregistreur crée
des morceaux WebM d’une minute ; chaque requête multipart envoie uniquement le
morceau concerné, strictement dans l’ordre, à `VITE_UPLOAD_ENDPOINT` (ou au
`workerUrl` de configuration en mode statique). Les champs comprennent
`filename`, `partFilename`, `testerName`, `timestamp`, `sessionId`, `chunkIndex`,
`isFinal` et `file`. Chaque morceau bénéficie de six tentatives au maximum avec
un délai exponentiel. Le fichier complet
`<nom-nettoye>_YYYY-MM-DD_HH-mm-ss.webm` reste téléchargé localement à l’arrêt ;
en cas d’échec définitif d’envoi, un bouton permet de le télécharger à nouveau.
Les cases des consignes restent locales au navigateur.

## Lancer l’application

Servez le dossier en HTTPS ou sur `localhost`, puis ouvrez `index.html`.
Autorisez le partage d’écran et l’accès au microphone lorsque le navigateur le
demande. Arrêtez l’enregistrement avec le bouton ou depuis l’interface native de
partage d’écran : le fichier vidéo WebM est alors téléchargé localement.
Une copie est aussi envoyée en multipart/form-data au Worker configuré dans
`public/config.json`. En cas d’échec de l’envoi, l’erreur est affichée et le
téléchargement local reste disponible.

Le site cible doit autoriser son intégration dans une iframe. Certains sites,
dont DuckDuckGo, la bloquent via leur politique de sécurité ; dans ce cas,
remplacez `targetUrl` par l’adresse d’un site qui autorise l’intégration.
