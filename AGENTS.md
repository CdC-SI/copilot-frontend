# AGENTS.md — copilot-frontend

Frontend Angular de ZIA (ZAS/EAK-Copilot) : chat RAG en streaming, gestion des corpus/sources,
outils métier (`/tools` : résumé de carrière, analyse de documents, Sumex) et
administration (workspaces, FAQ, sources, alertes, feedback/KPI, comptes, rétention).

## Stack

- **Angular 22** (composants **standalone**, sans NgModule : `bootstrapApplication` dans `main.ts`, providers dans
  `app.config.ts` dont `provideZoneChangeDetection()`, routes dans `app.routes.ts`), **TypeScript 6.0**, **RxJS**,
  Node 22.22+/24.15+ (`engines`). Templates en control flow (`@if`/`@for`/`@switch`) ;
  OnPush + signals pour le chat (page, sous-composants, composants partagés du chat) ; `ChangeDetectionStrategy.Eager`
  explicite ailleurs (corpus, admin, outils, aide). Le `router-outlet` est dans
  `ob-master-layout`, OnPush : `AppComponent.ngDoCheck` le marque à chaque cycle pour que les pages routées se
  mettent à jour après un timer ou une réponse HTTP (à retirer quand elles seront en signals).
- UI : **Oblique 16** (`@oblique/oblique`, master layout, inputs en signals) + Angular Material/CDK 22
  + **ZDS 22** (`@zas-design-system/zas-design-system` : environnements, gateway, jeton `blue`).
- i18n : **ngx-translate 18** (`TranslateService` fourni par `provideObliqueConfiguration`,
  `TranslatePipe` importé par chaque composant, `getCurrentLang()`), fichiers `src/assets/i18n/{fr,de,it}.json`.
- Tests : **Jest 30** via `@angular-builders/jest` (`tests/` : `jest.config.js`, `setupJest.ts`, mocks).
  Les paquets publiés en ESM seul (`.js`) importés par les composants doivent figurer dans
  `transformIgnorePatterns` (`jest.config.js`). Instancier une classe qui utilise `inject()` hors TestBed :
  `runInInjectionContext(Injector.create({providers: [...]}), () => new Classe())`.
- Couverture : calculée sur tout `src/app` (`collectCoverageFrom`, y compris les fichiers sans test), rapport
  `coverage/` (html, lcov, `coverage-summary.json`). Seuils **à cliquet** par dossier (`coverageThreshold` dans
  `jest.config.js`) : relevés au niveau atteint quand une PR l'améliore, jamais baissés. Un dossier listé est
  exclu du seuil `global`.
- Utilitaires de test partagés dans `src/testing/` (hors couverture) : `stream-events.ts` (fabriques
  d'événements du flux, `answerTurn`, `toSse`), `fixtures.ts` (utilisateur, titres, conversations) — sans
  dépendance Angular, importables par Jest et Playwright — et `angular.ts` (stubs `TranslateService`,
  notifications Oblique, `provideApiTesting()` : `HttpTestingController` et `backendApi` préfixé par `TEST_API`),
  `shared-components.ts` (icônes de test `provideTestIcons()`, `detectAsyncChanges(fixture)` pour un composant
  `Eager` mis à jour hors événement DOM — les tests sont sans zone.js) et `admin.ts` (stubs `ob-file-upload`,
  `MatDialog`/`MatDialogRef`, fabriques admin ; remplace `ng2-charts` : l'importer avant un composant à graphique).
  Les réutiliser plutôt que redéfinir des mocks locaux. Les services d'API sans logique sont testés ensemble,
  par table (`shared/services/api-services.spec.ts`) : y ajouter une ligne par nouvelle route.
- Specs de composants : remplacer les enfants lourds par des stubs (`TestBed.overrideComponent(X, {remove: {imports},
  add: {imports}})`, y compris `MatIcon`), piloter par le DOM ou `componentRef.setInput` (OnPush). Retirer
  `ObButtonDirective` des imports si une info-bulle est détruite pendant le test (l'observateur Oblique plante sous jsdom).
- e2e : **Playwright** (`playwright.config.ts`, dossier `e2e/`, hors Jest). `ng serve` est lancé sur le port 4300
  (réutilisé s'il tourne déjà) et le backend est simulé par `page.route` (`e2e/support/mock-backend.ts` :
  utilisateur, historique, réponses SSE scriptées ou erreurs HTTP (`reply`, `replyHttpError`), flux piloté étape par
  étape (`manualStream`), arrêt, reprise des générations en cours (`generations`, `resumeRequests`), décisions
  d'approbation, pièces jointes (envoi retenu par `gate()`, suivi), vues et
  fichiers des sources ; requêtes reçues notées pour les assertions ; requête non prévue → réponse vide notée dans `unexpected`).
  Routes génériques (`mock-rest.ts`) : `on(méthode, chemin, réponse)` (prioritaire sur les routes déjà déclarées), `collection(chemin, clé,
  éléments)` (ressource REST en mémoire : liste, création, modification, suppression) ; journal `requests` interrogé par
  `requestsTo(méthode, chemin)`. Renommage et suppression des conversations modifient l'historique simulé.
  Pages objets `e2e/support/chat-page.ts` (chat, historique), `corpus-page.ts` (+ `PersonalDocuments`, documents
  personnels simulés), `admin-page.ts` ; sélecteurs par rôle et libellé accessibles (fr). Navigateur : Edge du
  poste (`channel: 'msedge'`, téléchargement des navigateurs Playwright bloqué) ; `E2E_CHANNEL=chromium` sinon.
- Lint/format : ESLint 10 en flat config (`eslint.config.mjs`, paquets `angular-eslint` et
  `typescript-eslint`) + Prettier (`.prettierrc`).
- `package.json` : `allowScripts` liste les paquets autorisés à exécuter un script d'installation,
  épinglés par version : à revoir à chaque montée de version (`npm approve-scripts`, npm ≥ 11.16).

## Commandes

- Dev : `npm run start:dev` (proxy `/zia/api/**` → `http://localhost:8080`, voir `proxy.conf.json`).
- Build : `npm run build` ; production : `npm run build:prod`.
- Tests : `npm test` (Jest, avec couverture) ; un fichier : `npx ng test --test-path-patterns=<motif>`.
- e2e : `npm run e2e` (Playwright) ; un parcours : `npm run e2e -- --grep <motif>` ; rapport :
  `npx playwright show-report`.
- Lint : `npm run lint` ; correction auto : `npm run format`.
- Après une modification : au minimum `npm run build` (ou les diagnostics IDE), plus `npm run lint`
  sur les fichiers touchés, avant de conclure.

## Organisation (`src/app`)

- `core/app-configuration/` : configuration par environnement (détection via l'URL), gateway,
  authentification. `token.ts` contient un jeton mock **local** : ne jamais committer de modification.
- `chat/` : `chat.component` (conteneur fin), sous-composants `chat-sidebar`, `chat-timeline`, `chat-composer`
  (+ `chat-attachments`) ; état dans `ChatStore` (façade signals, fournie par la page) et ses stores
  (conversations, génération, pièces jointes) ; `chat/services/` (stream processor, conversation manager, suggestions,
  autocomplete). Les messages sont immuables (remplacés, identifiés par `clientId`). Polling : `shared/utils/poll-until.ts`.
- Génération détachée (T6) : la génération se poursuit côté backend malgré une coupure (seul Stop l'interrompt). Les
  événements SSE portent un `id` ; `ChatGenerationStore` reprend un flux coupé avant `done` par
  `GET /api/conversations/{cid}/generations/{messageId}/events` + `Last-Event-ID` (délais `RESUME_DELAYS_MS`), et relit
  la conversation sur 404 (génération terminée). À l'ouverture d'une conversation, `generation` (réponse en cours)
  est suivie par `ChatStore` (l'échange qu'elle remplace est masqué).
- `corpus/`, `tools/<outil>/`, `admin/<écran>/`, `tips/`.
- `shared/` : `components`, `services` (API, auth…), `interceptors`, `model`, `pipes`, `utils`,
  `constants`.
- Les appels API passent par `ConfigurationService.backendApi(subPath)`.
- Citations (F2c) : le texte des réponses contient le marqueur canonique `[^n]` (numéro de la source affichée,
  événement SSE `citation {n, source}` puis `source` avec `citation`). Helpers dans `shared/utils/citations.ts`
  (traitement hors code, retrait, conversion pour la copie) ; pastilles posées après le rendu Markdown par la
  directive `markdown[zcoCitations]` (`shared/components/citations/`). Toute sortie texte d'une réponse (copie,
  lecture vocale, FAQ…) doit convertir ou retirer les marqueurs.
- Panneau des sources (F2d) : `shared/components/source-viewer/`. `SourceViewerStore` est fourni par la page hôte
  (chat, corpus) ; sans lui, les sources gardent le téléchargement et les liens directs. Le panneau charge
  `GET /api/source-documents/{id}` (`SourceView` : `display` choisi par le backend) puis `/file` pour un PDF.
  pdf.js (`pdfjs-dist`) n'est chargé qu'à l'ouverture d'un PDF (chunk à la demande, `PdfJsService`) ; le worker est
  bundlé par le build (`pdf.worker.ts` → `worker-<hash>.js`, créé par `pdf-worker.ts`) : ne jamais servir de `.mjs`,
  l'image nginx ZAS les envoie en `text/plain` (module refusé). CMaps, polices standard, WASM et profils ICC sont
  copiés dans `assets/pdfjs` par `angular.json` (aucun CDN).
  Dans le chat (côte à côte, au-delà de 1100 px), la poignée `PanelResizerDirective` règle la largeur du panneau
  (souris, flèches, Début / Fin, double-clic : largeur par défaut), conservée dans `localStorage`
  (`zco.sourceViewer.width`) ; les groupes repliés de l'historique le sont aussi (`zco.chatHistory.collapsed`).
  Tests : remplacer `PdfJsService` par un faux (jsdom n'a ni canvas ni `Blob.arrayBuffer`) ; le rendu réel
  est couvert par l'e2e `source-viewer.spec.ts` (PDF généré par `e2e/support/pdf.ts`).
- Panneau « Documents » (artefacts, F4b) : `chat/artifacts/`. `ArtifactsStore` (fourni par `ChatComponent`) charge la
  liste à chaque changement de conversation (`ArtifactService`, `/api/conversations/{id}/artifacts`, sans
  notification) ; un `tool_result` réussi de `create_document` / `edit_document` / `create_presentation` /
  `edit_presentation` (`ARTIFACT_TOOLS`) la recharge et ouvre
  le document modifié en dernier (pendant une édition, le document de l'utilisateur reste affiché). Il partage la place
  et la largeur du panneau des sources : ouvrir un document ferme les sources ; une source ouverte passe devant et, à sa
  fermeture, le document réapparaît. Édition (`PUT`) en « Mise en forme » (TipTap 3 + `@tiptap/markdown`,
  `artifacts/rich-editor/`, chargé à la demande via `RICH_EDITOR_LOADER` : chunk `tiptap` hors bundle initial ;
  repli sur le Markdown brut si le chargement échoue) ou en Markdown brut ; export DOCX / PDF. « Demander à ZIA » : un passage sélectionné en lecture
  (≤ `ASK_PASSAGE_MAX_LENGTH`) est cité en tête de la question (`ChatStore.prefill`). Jest : `marked` imbriqué par
  `@tiptap/markdown` (ESM) est transformé (`tests/jest.config.js`). Présentation (type `presentation`, F24b, contenu =
  plan JSON) : `artifacts/presentation-viewer/` affiche les aperçus PNG du backend (`…/slides/{n}`, chargés par
  `HttpClient` puis en URL `blob:`, libérées à chaque changement), miniatures, notes et « Demander à ZIA » sur la
  diapositive ; pas d'édition manuelle (ZIA la modifie), export PowerPoint seulement.
- Panneau « Contenu » (F31) : `chat/content-panel/`. `ContentPanelStore` (fourni par `ChatComponent`) arbitre la vue
  (`viewer` > `artifacts` > `list`) : la liste regroupe documents, pièces jointes envoyées et sources d'une réponse (la
  dernière dont une source a été ouverte, sinon la dernière réponse sourcée) ; chaque élément s'ouvre dans le panneau des
  sources (`openFiles` pour les pièces jointes : précédent / suivant dans le groupe) ou des documents, avec « Retour au
  contenu » (`back`). Fermer l'élément lu (bouton, Échap) ferme tout le panneau. Le raccourci « Contenu (n) » du
  composer ouvre la liste. `ChatAttachmentsStore` distingue les pièces jointes en attente (puces du composer) des
  envoyées (`markSent` à l'envoi, toutes celles traitées au chargement, fichier traduit ajouté par `sync` à la fin de
  la tâche `translation`) ; sans lien pièce jointe ↔ message côté backend, une pièce jointe abandonnée apparaît envoyée
  après rechargement.
- Raccourcis clavier (F32) : liste unique `KEYBOARD_SHORTCUTS` (`shared/components/keyboard-shortcuts/`), affichée par
  la page d'aide et le dialogue Ctrl+/ ; tout nouveau raccourci y est ajouté (libellés `shortcuts.*`). ↑ / ↓ dans la
  saisie : `autocomplete-input` émet `historyKey` (curseur en première / dernière ligne, sans modificateur, suggestions
  fermées), `ChatStore.recallQuestion` parcourt les questions de la conversation (`QuestionHistory`, brouillon restauré).
  Globaux dans `ChatComponent.onShortcut` (Ctrl ou ⌘, ignorés si une boîte de dialogue est ouverte) : Maj+Échap,
  Ctrl+Maj+O, Ctrl+Maj+Retour arrière (`ChatStore.editRequests` → `startEdit` du message via le fil), Ctrl+/.

## Principes d'ingénierie (sobriété)

Les agents de code produisent souvent bien plus de code que nécessaire, sans gain de réussite
(« Don't Over-Engineer It », arXiv:2612.04613). Pour toute tâche :

- Faire le plus petit changement qui satisfait entièrement le besoin.
- Réutiliser les abstractions et les patterns d'architecture existants.
- Pas de fonctionnalité spéculative ni de dépendance inutile.
- Pas de refactoring ni de reformatage sans lien avec la demande.
- Ajouter ou mettre à jour les tests nécessaires pour vérifier le comportement demandé (seuils de couverture compris).
- Préserver les garanties existantes de sécurité et de gestion des erreurs.
- Demander l'accord avant d'élargir le périmètre d'une tâche.
- Justifier chaque fichier modifié (corps de PR).
- Préférer la simplicité à l'extensibilité prématurée.

## Conventions de code

- Style Prettier : **tabulations**, guillemets simples, point-virgule, pas d'espace dans les accolades
  (`{a}`), pas de virgule finale, `arrowParens: avoid`.
- Injection avec `inject()` (`private readonly x = inject(X)`, déclaré après les champs publics : règle
  `member-ordering`), pas de paramètres de constructeur (`prefer-inject`). Services `providedIn: 'root'`.
- Composants standalone (`prefer-standalone`) : importer dans `imports` exactement ce que le template utilise
  (pas de module « fourre-tout ») ; utiliser le control flow (`@if`/`@for`), pas `*ngIf`/`*ngFor`.
- Tout texte visible passe par ngx-translate : ajouter la clé dans **fr, de et it** (y compris
  `aria-label`).
- Éviter `any` ; typer les modèles dans `shared/model`.
- Ajouter des tests Jest (`*.spec.ts` à côté du fichier) pour la logique de service/utilitaire modifiée ;
  un parcours utilisateur nouveau ou modifié s'accompagne d'un scénario e2e.

## Git

- Base d'intégration : `develop` ; production : `master`. Jamais de commit direct sur ces branches.
- Branches de travail : `feature/<nom>` (ou `chore/…`, `bugfix/…`) depuis `develop`, PR vers `develop`.
- Release : `release/<version>` depuis `develop` vers `master`.
- Messages de commit au format Conventional Commits (`feat: …`, `fix: …`, `chore: …`).
