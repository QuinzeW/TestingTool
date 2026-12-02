# TestingTool

Interface de test avec capture de l’écran et du microphone, réalisée sans
dépendance de build. L’URL du site testé se configure dans `public/config.json`.
Le microphone est capturé en mono avec les traitements automatiques du navigateur
désactivés. Un gain adaptatif plafonné et une compression légère sont appliqués
via Web Audio ; la jauge affiche le niveau après traitement.
Les consignes, le nom du testeur et l’envoi des enregistrements se configurent
également depuis le widget.

`public/config.json` accepte `targetUrl`, `workerUrl` et `tasks` (un tableau de
chaînes). Le testeur doit saisir son nom avant de démarrer. La session reste en
mémoire tant que la page n’est pas rechargée ou fermée ; le bouton permet de
reprendre après un arrêt avec le même identifiant, horodatage et compteur de
morceaux. L’enregistreur crée des morceaux WebM de 15 secondes ; chaque requête
multipart envoie uniquement le morceau concerné, strictement dans l’ordre, à
`VITE_UPLOAD_ENDPOINT` (ou au `workerUrl` de configuration en mode statique).
Le compteur de durée cumule les segments enregistrés sans inclure les pauses.
Les champs comprennent `filename`, `partFilename`, `testerName`, `timestamp`,
`sessionId`, `chunkIndex`, `isFinal` et `file`. Chaque morceau est envoyé une
seule fois afin d’éviter la création de doublons si la réponse du Worker est
ambiguë. Les transferts continuent en arrière-plan après l’arrêt et ne bloquent
pas la reprise. Les vidéos sont envoyées vers Google Drive via le Worker
configuré ; aucun fichier WebM n’est téléchargé localement après l’arrêt. En cas
d’échec, l’erreur est affichée et il faut vérifier Drive avant tout nouvel envoi.
Les cases des consignes restent locales au navigateur.

## Lancer l’application

Servez le dossier en HTTPS ou sur `localhost`, puis ouvrez `index.html`.
Autorisez le partage d’écran et l’accès au microphone lorsque le navigateur le
demande. Si aucun micro n’apparaît dans la liste, cliquez sur « Détecter les
microphones » et autorisez son accès dans le navigateur. Arrêtez l’enregistrement
avec le bouton ou depuis l’interface native de partage d’écran ; les morceaux
WebM sont envoyés vers Google Drive via le Worker configuré. Le bouton
« Reprendre l’enregistrement » continue la même session tant que cette page reste
ouverte. À chaque démarrage ou reprise, le sélecteur natif s’ouvre :
choisissez l’onglet, la fenêtre ou l’écran complet à capturer ; ne partagez pas
la fenêtre flottante elle-même. Pendant la pause, les flux précédents restent
actifs jusqu’à ce qu’une nouvelle cible soit choisie ; ils sont libérés à la
fermeture ou au rechargement de la page. La capture demande idéalement
1280 × 720 à 24 images/s (30 maximum). Depuis la fenêtre flottante, le sélecteur
de partage est demandé par la fenêtre principale. En cas d’échec de l’envoi,
l’erreur est affichée.

Certains sites bloquent leur intégration dans une iframe. Le bouton « Ouvrir le
site dans un nouvel onglet » permet alors d’accéder au site cible sans quitter
l’enregistreur. Si nécessaire, le bouton « Le site ne s’affiche pas ? » affiche
un message d’aide centré avec un lien direct vers l’URL configurée. Le bouton
« Mode fenêtre flottante » ouvre une petite fenêtre
contenant le nom du testeur, les consignes repliables et les commandes
d’enregistrement. Si vous naviguez entre plusieurs onglets ou fenêtres, partagez
l’écran entier ou une fenêtre qui contient le site et le widget, et gardez le
partage actif pendant le test.

## Administration

Ouvrez directement `admin.html` pour accéder à la page d’administration, protégée
par le code `1234` par défaut. Si l’application est compilée avec Vite, la
variable `VITE_BACKOFFICE_PIN` permet de définir un autre code. Ce code protège
seulement l’interface : dans une application statique, il ne constitue pas un
contrôle d’accès sécurisé.

La page permet de modifier l’URL cible et les consignes ; les changements sont
enregistrés dans le stockage local du navigateur, qui a priorité sur
`public/config.json`, et sont répercutés dans les pages de test déjà ouvertes.
Le bouton d’export télécharge la configuration courante sous forme de
`config.json`.

Les morceaux transmis sont nommés
`<testeur>_YYYY-MM-DD_HH-mm-ss_part-0000.webm`,
`<testeur>_YYYY-MM-DD_HH-mm-ss_part-0001.webm`, etc. Dans l’admin, sélectionnez
un fichier WebM à convertir, plusieurs fichiers WebM à assembler ou un dossier
de session ; l’ordre naturel des noms est utilisé. Les fichiers sont ré-encodés
en MP4 H.264/AAC, normalisé en 1280 × 720 à 24 images/s. Le redimensionnement
conserve les proportions, ajoute des bandes noires au besoin et la cadence
constante absorbe les changements de dimensions pendant la capture. Le nom de
sortie est déduit du fichier ou dossier sélectionné ; il peut être ajusté dans le
champ prévu à cet effet.
Le moteur FFmpeg WebAssembly et ses utilitaires sont chargés à la demande depuis
jsDelivr ; une connexion Internet est donc requise pour l’assemblage. La sortie
est nommée `<testeur>_YYYY-MM-DD_HH-mm-ss.mp4`, avec `libx264 -crf 28`, audio
AAC à `96k` et `-movflags +faststart`.
L’admin affiche les journaux FFmpeg pendant l’assemblage ; les fichiers écrits
dans son système virtuel et leur ordre dans `concat_list.txt` y sont également
indiqués pour faciliter le diagnostic.
