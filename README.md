# Llista de la compra (web pròpia)

La mateixa app de la llista, però com a web pròpia: s'instal·la al mòbil com una app (pantalla completa, sense barra del navegador) i el micròfon verd funciona amb un sol toc.

## Què has de fer tu (un sol cop, des de l'ordinador, ~15 minuts)

### A. Firebase (on es guarda la llista)
1. Entra a https://console.firebase.google.com amb el compte de Google que farà d'administrador.
2. **Crea un projecte** → nom `llista-compra` → pots desactivar Google Analytics → Crea.
3. A la pàgina del projecte, prem la icona **</>** (Web) → sobrenom `Llista` → **Registra l'app** (no cal marcar Hosting).
4. Et mostra un bloc `const firebaseConfig = { ... }`. **Copia'l i envia-me'l** (no és secret: és l'adreça del projecte).
5. Menú esquerre → **Compilació → Firestore Database** → Crea base de dades → ubicació `europe-west` → **mode producció**.
6. Menú esquerre → **Compilació → Authentication** → Comença → **Google** → Activa → tria el correu d'assistència → Desa.

### B. GitHub (on viu la web)
1. Entra (o crea un compte) a https://github.com.
2. Crea un repositori **públic** buit anomenat `llista-compra`.
3. Connecta GitHub amb Claude: https://claude.ai/connect-github
4. Digues-me el teu nom d'usuari de GitHub.

## Què faig jo després (amb el teu vistiplau abans de publicar)
1. Poso el teu `firebaseConfig` a `config.js`.
2. Et passo les **regles de seguretat** (`firestore.rules`) per enganxar a Firestore → Regles → Publica. Només hi podran entrar els correus de la família.
3. Pujo la web al repositori i activo GitHub Pages. Quedarà a `https://<usuari>.github.io/llista-compra/`.
4. A Firebase → Authentication → Configuració → **Dominis autoritzats** → afegeix `<usuari>.github.io`.

## Primer cop al mòbil
1. Obre l'adreça amb **Chrome** → **Entra amb Google** (la primera persona que entra queda com a administradora).
2. Prem **Importa la llista inicial** (325 productes amb les creus i botigues actuals).
3. Menú ⋮ de Chrome → **Afegeix a la pantalla d'inici** / **Instal·la l'app**. A partir d'ara s'obre des de la icona, a pantalla completa.
4. A baix de tot, **Qui hi té accés** → afegeix els correus de Google de la família. Cada persona entra amb el seu compte.

## Fitxers
- `index.html` — l'app (la mateixa que l'artifact)
- `shim.js` — connexió amb Firebase, entrada amb Google, micròfon del navegador, accés de la família
- `config.js` — dades del projecte Firebase (per omplir)
- `seed.json` — la llista actual per importar
- `firestore.rules` — regles de seguretat
- `manifest.webmanifest`, `sw.js`, `icons/` — perquè s'instal·li com una app i obri sense cobertura
