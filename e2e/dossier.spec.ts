import {Locator, Page} from '@playwright/test';
import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import {textPdf} from './support/pdf';
import {answerTurn, streamEvents} from '../src/testing/stream-events';
import {aChatTitle, aConversation} from '../src/testing/fixtures';
import type {DossierDocument} from '../src/app/shared/model/dossier';

test.describe('Mode Dossier', () => {
	const aDocument = (patch: Partial<DossierDocument>): DossierDocument => ({
		externalId: 'D-1',
		date: '2025-03-04',
		type: 'Décision',
		typeCode: 'DEC',
		description: 'Décision de rente',
		comment: '',
		pages: 1,
		businessItem: 'B-1',
		...patch
	});

	const header = (page: Page): Locator => page.locator('zco-dossier-header');
	const documents = (page: Page): Locator => page.locator('zco-dossier-documents');

	/** Ouvre un dossier depuis la colonne gauche (« Ouvrir un dossier », puis NAVS). */
	const openDossier = async (page: Page, navs = '756.1234.5678.97'): Promise<void> => {
		await page.getByRole('button', {name: 'Ouvrir un dossier'}).click();
		await page.getByRole('textbox', {name: 'Numéro AVS'}).fill(navs);
		await page.getByRole('button', {name: 'Ouvrir le dossier'}).click();
	};

	test.beforeEach(({backend}) => {
		backend.dossierPerson = {
			person: {
				navs: '7561234567897',
				lastName: 'Muster',
				firstName: 'Anna',
				birthDate: '1980-02-01',
				sex: 'F',
				nationality: 'CH',
				navsActive: true,
				fictitious: true
			}
		};
		backend.dossierDocuments = {
			total: 2,
			truncated: false,
			documents: [aDocument({}), aDocument({externalId: 'D-2', date: '2024-01-10', type: 'Courrier', typeCode: 'LET', description: 'Courrier de la caisse'})]
		};
		backend.dossierFiles.set('D-1', {body: textPdf(['Rente accordée']), contentType: 'application/pdf'});
	});

	test('ouvre un dossier par NAVS, consulte l’assuré et ses documents, puis le détache', async ({page, backend}) => {
		const chat = new ChatPage(page);
		await chat.open();
		await expect(header(page)).toHaveCount(0);

		// Saisie dépliée dans la colonne gauche, focus compris ; Échap l'annule et rend le focus au bouton.
		await page.getByRole('button', {name: 'Ouvrir un dossier'}).click();
		const navs = page.getByRole('textbox', {name: 'Numéro AVS'});
		await expect(navs).toBeFocused();
		await navs.press('Escape');
		await expect(page.getByRole('button', {name: 'Ouvrir un dossier'})).toBeFocused();

		// NAVS invalide (chiffre de contrôle) : refusé sans appel au backend.
		await page.getByRole('button', {name: 'Ouvrir un dossier'}).click();
		await navs.fill('756.1234.5678.98');
		await page.getByRole('button', {name: 'Ouvrir le dossier'}).click();
		await expect(page.getByText('Numéro AVS invalide')).toBeVisible();
		expect(backend.requestsTo('PUT', /\/dossier$/)).toHaveLength(0);

		await navs.fill('756 1234 5678 97');
		await page.getByRole('button', {name: 'Ouvrir le dossier'}).click();

		// Poste de travail : assuré en tête, historique replié, documents au centre.
		await expect(page.getByRole('heading', {name: 'Muster Anna'})).toBeVisible();
		await expect(header(page)).toContainText('756.1234.5678.97');
		await expect(header(page)).toContainText('01.02.1980');
		await expect(header(page).getByRole('note')).toHaveText('Données fictives (en développement)');
		await expect(page.getByRole('button', {name: 'Ouvrir un dossier'})).toBeHidden();
		expect(backend.requestsTo('PUT', /\/dossier$/)[0].body).toEqual({navs: '756.1234.5678.97'});

		// Documents regroupés par année, filtrés par type ou par recherche.
		const rows = documents(page).locator('.document');
		await expect(rows).toHaveCount(2);
		await expect(documents(page).getByRole('heading', {level: 3})).toHaveText(['2025', '2024']);
		await documents(page).getByRole('button', {name: 'Courrier 1', exact: true}).click();
		await expect(rows).toHaveCount(1);
		await expect(rows).toContainText('Courrier de la caisse');
		await documents(page).getByRole('button', {name: 'Tous les types 2', exact: true}).click();
		await documents(page).getByRole('searchbox', {name: 'Rechercher un document'}).fill('rente');
		await expect(rows).toHaveCount(1);
		await expect(rows).toContainText('Décision de rente');
		await documents(page).getByRole('searchbox', {name: 'Rechercher un document'}).fill('');

		// Ouverture dans la visionneuse, à la place de la liste ; retour aux documents.
		await documents(page)
			.getByRole('button', {name: /Décision de rente/})
			.first()
			.click();
		const viewer = page.locator('zco-source-viewer-panel');
		await expect(viewer.locator('#source-viewer-title')).toHaveText('Décision de rente.pdf');
		await expect(viewer.getByText('Rente accordée')).toBeVisible();
		await expect(documents(page)).toBeHidden();
		await page.getByRole('button', {name: 'Documents', exact: true}).click();
		await expect(viewer).toHaveCount(0);
		await expect(rows).toHaveCount(2);
		await expect(
			documents(page)
				.getByRole('button', {name: /Décision de rente/})
				.first()
		).toBeFocused();

		// Question préparée dans la saisie, sans envoi.
		await documents(page).getByRole('button', {name: 'Questionner ce document : Décision de rente'}).click();
		await expect(chat.composer).toHaveValue('À propos du document « Décision de rente » du 04.03.2025 (identifiant D-1) : ');
		await expect(chat.composer).toBeFocused();
		expect(backend.chatRequests).toHaveLength(0);

		// Résumé demandé aussitôt, dans la conversation du dossier.
		backend.reply(...answerTurn('La rente est accordée.'));
		await documents(page).getByRole('button', {name: 'Résumer ce document : Courrier de la caisse'}).click();
		await expect(chat.answers.last()).toContainText('La rente est accordée.');
		const [request] = backend.chatRequests;
		expect(request.query).toBe('Résume le document « Courrier de la caisse » du 10.01.2024 (identifiant D-2).');
		expect(backend.dossiers.get(request.conversationId!)).toBe('756.1234.5678.97');

		// Détacher : la conversation reste, en mode classique.
		await header(page).getByRole('button', {name: 'Détacher le dossier'}).click();
		await expect(header(page)).toHaveCount(0);
		await expect(chat.answers.last()).toContainText('La rente est accordée.');
		await expect(page.getByRole('button', {name: 'Ouvrir un dossier'})).toBeVisible();
		expect(backend.requestsTo('DELETE', /\/dossier$/)).toHaveLength(1);
		expect(backend.dossiers.size).toBe(0);
		expect(backend.unexpected.filter(path => path.includes('/dossier'))).toEqual([]);
	});

	test('fermer le dossier ouvre une nouvelle conversation et garde le dossier attaché', async ({page, backend}) => {
		const chat = new ChatPage(page);
		await chat.open();
		await openDossier(page);
		await expect(page.getByRole('heading', {name: 'Muster Anna'})).toBeVisible();

		await header(page).getByRole('button', {name: 'Fermer le dossier'}).click();

		await expect(header(page)).toHaveCount(0);
		await expect(chat.composer).toBeFocused();
		expect(backend.dossiers.size).toBe(1);
		expect(backend.requestsTo('DELETE', /\/dossier$/)).toHaveLength(0);
	});

	test('signale un NAVS refusé par le backend sans quitter la conversation', async ({page, backend}) => {
		await backend.on('PUT', /\/dossier$/, () => ({status: 503, json: {MESSAGE: 'UNAVAILABLE'}}));
		const chat = new ChatPage(page);
		await chat.open();

		await openDossier(page);

		await expect(page.getByRole('alert')).toHaveText('Le service des dossiers est momentanément indisponible.');
		await expect(header(page)).toHaveCount(0);
	});

	test('sur écran étroit, alterne entre le dossier et la conversation', async ({page}) => {
		await page.setViewportSize({width: 1000, height: 800});
		const chat = new ChatPage(page);
		await chat.open();
		await openDossier(page);

		const panes = page.getByRole('group', {name: 'Affichage du dossier'});
		await expect(panes.getByRole('button', {name: 'Dossier'})).toHaveAttribute('aria-pressed', 'true');
		await expect(documents(page)).toBeVisible();
		await expect(chat.composer).toBeHidden();

		await documents(page).getByRole('button', {name: 'Questionner ce document : Décision de rente'}).click();
		await expect(panes.getByRole('button', {name: 'Conversation'})).toHaveAttribute('aria-pressed', 'true');
		await expect(chat.composer).toBeVisible();
		await expect(documents(page)).toBeHidden();

		await panes.getByRole('button', {name: 'Dossier'}).click();
		await expect(documents(page)).toBeVisible();
	});

	test('sur écran étroit, une source citée s’ouvre dans le volet du dossier puis rend la main à la conversation', async ({page, backend}) => {
		const guide = {documentId: 'chunk-1', type: 'FILE', link: 'directives/guide-avs.pdf', pageNumber: '4'} as const;
		backend.sourceViews.set('chunk-1', {
			id: 'chunk-1',
			origin: 'DOCUMENT',
			display: 'PDF',
			title: 'guide-avs.pdf',
			excerptTruncated: false,
			fileAvailable: true
		});
		backend.sourceFiles.set('chunk-1', {body: textPdf(['Délai de 30 jours']), contentType: 'application/pdf'});
		backend.reply(
			streamEvents.start(),
			streamEvents.citation(1, guide),
			streamEvents.text('Le délai est de 30 jours [^1].'),
			streamEvents.source({...guide, citation: 1}),
			streamEvents.done()
		);
		await page.setViewportSize({width: 1000, height: 800});
		const chat = new ChatPage(page);
		await chat.open();
		await openDossier(page);
		// Document ouvert puis conversation affichée, visionneuse laissée ouverte.
		await documents(page)
			.getByRole('button', {name: /Décision de rente/})
			.first()
			.click();
		const panes = page.getByRole('group', {name: 'Affichage du dossier'});
		await panes.getByRole('button', {name: 'Conversation'}).click();
		await chat.ask('Quel est le délai ?');

		const citation = chat.timeline.getByRole('button', {name: 'Source 1 : guide-avs.pdf'});
		await citation.click();
		const viewer = page.locator('zco-source-viewer-panel');
		await expect(viewer.getByText('Délai de 30 jours')).toBeVisible();
		await expect(panes.getByRole('button', {name: 'Dossier'})).toHaveAttribute('aria-pressed', 'true');

		await page.keyboard.press('Escape');
		await expect(viewer).toHaveCount(0);
		await expect(panes.getByRole('button', {name: 'Conversation'})).toHaveAttribute('aria-pressed', 'true');
		await expect(citation).toBeFocused();
	});

	test('propose d’ouvrir le dossier d’un NAVS saisi, en gardant la question', async ({page, backend}) => {
		const chat = new ChatPage(page);
		await chat.open();
		const detected = page.getByRole('button', {name: 'Ouvrir le dossier 756.1234.5678.97'});

		await chat.composer.fill('Quelles décisions pour 756.1234.5678.98 ?');
		await expect(detected).toHaveCount(0);
		await chat.composer.fill('Quelles décisions pour 7561234567897 ?');
		await detected.click();

		await expect(page.getByRole('heading', {name: 'Muster Anna'})).toBeVisible();
		await expect(chat.composer).toHaveValue('Quelles décisions pour 7561234567897 ?');
		await expect(chat.composer).toBeFocused();
		await expect(detected).toHaveCount(0);
		expect(backend.requestsTo('PUT', /\/dossier$/)[0].body).toEqual({navs: '756.1234.5678.97'});

		backend.reply(...answerTurn('Une décision de rente.'));
		await chat.sendButton.click();
		await expect(chat.answers.last()).toContainText('Une décision de rente.');
		expect(backend.dossiers.get(backend.chatRequests[0].conversationId!)).toBe('756.1234.5678.97');
	});

	test('sur écran étroit, le dossier épinglé depuis la saisie garde la conversation affichée', async ({page}) => {
		await page.setViewportSize({width: 1000, height: 800});
		const chat = new ChatPage(page);
		await chat.open();

		await chat.composer.fill('Rente de 756.1234.5678.97 ?');
		await page.getByRole('button', {name: 'Ouvrir le dossier 756.1234.5678.97'}).click();

		const panes = page.getByRole('group', {name: 'Affichage du dossier'});
		await expect(panes.getByRole('button', {name: 'Conversation'})).toHaveAttribute('aria-pressed', 'true');
		await expect(chat.composer).toBeFocused();
		await expect(documents(page)).toBeHidden();
	});

	test('ouvre un dossier depuis l’écran d’accueil, avec des exemples propres au dossier', async ({page}) => {
		const chat = new ChatPage(page);
		await chat.open();
		const door = chat.timeline.getByRole('button', {name: 'Travailler sur le dossier d’un assuré'});

		await door.click();
		await chat.timeline.getByRole('textbox', {name: 'Numéro AVS'}).press('Escape');
		await expect(door).toBeFocused();

		await door.click();
		await chat.timeline.getByRole('textbox', {name: 'Numéro AVS'}).fill('756.1234.5678.97');
		await chat.timeline.getByRole('button', {name: 'Ouvrir le dossier', exact: true}).click();

		await expect(page.getByRole('heading', {name: 'Muster Anna'})).toBeVisible();
		await expect(door).toHaveCount(0);
		await expect(chat.timeline.getByText('Que souhaitez-vous savoir sur ce dossier ?')).toBeVisible();
		await chat.timeline.getByRole('button', {name: 'Résume la dernière décision du dossier'}).click();
		await expect(chat.composer).toHaveValue('Résume la dernière décision du dossier');
	});

	test('signale les conversations d’un dossier dans l’historique et les rouvre en mode Dossier', async ({page, backend}) => {
		backend.titles = [aChatTitle({conversationId: 'c1', title: 'Rente de Mme Muster', timestamp: new Date()})];
		backend.conversations.set('c1', aConversation('c1', 'Quelle rente ?', 'Une rente de vieillesse.'));
		backend.dossiers.set('c1', '756.1234.5678.97');
		const chat = new ChatPage(page);
		await chat.open();

		await expect(chat.historyItem('Rente de Mme Muster')).toContainText('Dossier 756.1234.5678.97');
		await chat.openConversation('Rente de Mme Muster');

		await expect(page.getByRole('heading', {name: 'Muster Anna'})).toBeVisible();
		await expect(chat.answers.last()).toContainText('Une rente de vieillesse.');
	});

	test('sans rôle Gaime, aucun dossier n’est proposé et la conversation d’un dossier s’ouvre en mode classique', async ({page, backend}) => {
		backend.user = {...backend.user, features: []};
		backend.titles = [aChatTitle({conversationId: 'c1', title: 'Rente de Mme Muster', timestamp: new Date()})];
		backend.conversations.set('c1', aConversation('c1', 'Quelle rente ?', 'Une rente de vieillesse.'));
		backend.dossiers.set('c1', '756.1234.5678.97');
		const chat = new ChatPage(page);
		await chat.open();

		await expect(page.getByRole('button', {name: /Ouvrir (un|le) dossier/})).toHaveCount(0);
		await chat.composer.fill('Quelles décisions pour 7561234567897 ?');
		await expect(page.getByRole('button', {name: 'Ouvrir le dossier 756.1234.5678.97'})).toHaveCount(0);

		await chat.openConversation('Rente de Mme Muster');
		await expect(chat.answers.last()).toContainText('Une rente de vieillesse.');
		await expect(header(page)).toHaveCount(0);
		expect(backend.requestsTo('GET', /\/dossier\//)).toHaveLength(0);
	});
});
