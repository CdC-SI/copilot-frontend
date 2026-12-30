import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import {streamEvents as ev} from '../src/testing/stream-events';

/**
 * Panneau « Documents » (artefacts, F4b) : un document rédigé par ZIA s'ouvre à côté du fil ; export Word / PDF,
 * édition mise en forme ou en Markdown, « Demander à ZIA » sur un passage, réouverture depuis le panneau « Contenu »
 * (raccourci du composer). Une
 * présentation (F24b) s'affiche dans la visionneuse de diapositives, exportable en PowerPoint.
 */
test('Documents : ouverture après l’outil, export, édition, réouverture et « Demander à ZIA »', async ({page, backend}) => {
	const stream = await backend.manualStream();
	const chat = new ChatPage(page);
	await chat.open();
	await chat.ask('Rédige un courrier de refus');

	backend.artifacts = [
		{
			id: 'a1',
			type: 'document',
			title: 'Courrier de refus',
			content: '# Courrier de refus\n\nMadame, Monsieur,',
			createdAt: '2026-12-14T09:00:00Z',
			updatedAt: '2026-12-14T09:00:00Z'
		}
	];
	await stream.send(ev.start(), ev.toolCall('t1', 'create_document', {title: 'Courrier de refus'}), ev.toolResult('t1', 'create_document'));
	const panel = page.getByRole('complementary', {name: 'Courrier de refus'});
	await expect(panel).toBeVisible();
	await expect(panel.getByRole('heading', {level: 1, name: 'Courrier de refus'})).toBeVisible();
	await stream.send(ev.text('Voici le courrier.'), ev.done());
	await stream.close();
	await expect(chat.toolSteps(chat.answers.last()).getByText('Rédaction d’un document')).toHaveCount(1);

	const downloading = page.waitForEvent('download');
	await panel.getByRole('button', {name: 'PDF'}).click();
	expect((await downloading).suggestedFilename()).toBe('Courrier de refus.pdf');
	expect(backend.requestsTo('GET', /\/artifacts\/a1\/export$/)[0].query).toEqual({format: 'pdf'});

	await panel.getByRole('button', {name: 'Modifier'}).click();
	const editor = panel.getByRole('textbox', {name: 'Contenu du document'});
	await editor.click();
	await editor.press('Control+End');
	await editor.pressSequentially(' bonjour');
	await editor.press('Enter');
	await panel.getByRole('button', {name: 'Gras'}).click();
	await editor.pressSequentially('Cordialement');
	await panel.getByRole('button', {name: 'Markdown'}).click();
	await expect(panel.getByLabel('Contenu (Markdown)')).toHaveValue(/Madame, Monsieur, bonjour\n\n\*\*Cordialement\*\*/);
	await panel.getByRole('button', {name: 'Enregistrer'}).click();
	await expect(panel.getByRole('button', {name: 'Modifier'})).toBeVisible();
	const saved = backend.requestsTo('PUT', /\/artifacts\/a1$/)[0].body as {title: string; content: string};
	expect(saved.title).toBe('Courrier de refus');
	expect(saved.content.trimEnd()).toBe('# Courrier de refus\n\nMadame, Monsieur, bonjour\n\n**Cordialement**');

	await panel.getByRole('button', {name: 'Fermer le panneau des documents'}).click();
	await expect(panel).toHaveCount(0);
	await page.getByRole('button', {name: 'Contenu (1)'}).click();
	const list = page.getByRole('complementary', {name: 'Contenu de la conversation'});
	await expect(list.getByRole('heading', {level: 3, name: /Documents/})).toBeVisible();
	await list.getByRole('button', {name: /Courrier de refus/}).click();
	await expect(panel).toBeVisible();
	await panel.getByRole('button', {name: 'Retour au contenu'}).click();
	await expect(list.getByRole('button', {name: /Courrier de refus/})).toBeFocused();
	await list.getByRole('button', {name: /Courrier de refus/}).click();
	await expect(panel.getByText('Cordialement')).toBeVisible();

	await panel.getByText('Madame, Monsieur, bonjour').selectText();
	await panel.getByRole('button', {name: 'Demander à ZIA'}).click();
	await expect(chat.composer).toHaveValue('À propos de ce passage du document « Courrier de refus » :\n> Madame, Monsieur, bonjour\n\n');
	await expect(chat.composer).toBeFocused();
});

test('Documents : visionneuse d’une présentation, navigation, export PowerPoint et « Demander à ZIA »', async ({page, backend}) => {
	const stream = await backend.manualStream();
	const chat = new ChatPage(page);
	await chat.open();
	await chat.ask('Prépare une présentation sur la réforme');

	backend.artifacts = [
		{
			id: 'p1',
			type: 'presentation',
			title: 'Réforme AVS',
			content: JSON.stringify({
				slides: [
					{layout: 'title', title: 'Réforme AVS', subtitle: '2026'},
					{layout: 'content', title: 'Calendrier', bullets: ['Consultation'], notes: 'Insister sur les délais'}
				]
			}),
			createdAt: '2026-12-14T09:00:00Z',
			updatedAt: '2026-12-14T09:00:00Z'
		}
	];
	await stream.send(ev.start(), ev.toolCall('t1', 'create_presentation', {title: 'Réforme AVS'}), ev.toolResult('t1', 'create_presentation'));
	const panel = page.getByRole('complementary', {name: 'Réforme AVS'});
	await expect(panel.getByRole('img', {name: 'Réforme AVS'})).toBeVisible();
	await stream.send(ev.text('Voici la présentation.'), ev.done());
	await stream.close();
	await expect(chat.toolSteps(chat.answers.last()).getByText('Création d’une présentation')).toHaveCount(1);
	await expect(panel.getByRole('button', {name: 'Modifier'})).toHaveCount(0);
	await expect(panel.getByRole('button', {name: 'PDF'})).toHaveCount(0);
	expect(backend.requestsTo('GET', /\/artifacts\/p1\/slides\/\d+$/)).toHaveLength(2);

	await panel.getByRole('button', {name: 'Diapositive suivante'}).click();
	await expect(panel.getByText('Diapositive 2 sur 2')).toBeVisible();
	await expect(panel.getByRole('img', {name: 'Calendrier'})).toBeVisible();
	await expect(panel.getByText('Insister sur les délais')).toBeVisible();
	await panel.getByRole('button', {name: 'Diapositive 1 : Réforme AVS'}).click();
	await expect(panel.getByText('Diapositive 1 sur 2')).toBeVisible();
	await page.keyboard.press('ArrowRight');
	await expect(panel.getByText('Diapositive 2 sur 2')).toBeVisible();

	const downloading = page.waitForEvent('download');
	await panel.getByRole('button', {name: 'PowerPoint'}).click();
	expect((await downloading).suggestedFilename()).toBe('Réforme AVS.pptx');
	expect(backend.requestsTo('GET', /\/artifacts\/p1\/export$/)[0].query).toEqual({format: 'pptx'});

	await panel.getByRole('button', {name: 'Demander à ZIA'}).click();
	await expect(chat.composer).toHaveValue('À propos de la diapositive 2 (« Calendrier ») de la présentation « Réforme AVS » :\n\n');
	await expect(chat.composer).toBeFocused();
});
