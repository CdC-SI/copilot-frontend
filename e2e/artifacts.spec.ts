import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import {streamEvents as ev} from '../src/testing/stream-events';

/**
 * Panneau « Documents » (artefacts, F4b) : un document rédigé par ZIA s'ouvre à côté du fil ; export Word / PDF,
 * édition du Markdown avec aperçu, réouverture depuis le composer.
 */
test('Documents : ouverture après l’outil, export, édition et réouverture', async ({page, backend}) => {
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
	await panel.getByLabel('Contenu (Markdown)').fill('# Courrier de refus\n\nMadame,');
	await panel.getByRole('button', {name: 'Aperçu'}).click();
	await expect(panel.getByText('Madame,')).toBeVisible();
	await panel.getByRole('button', {name: 'Enregistrer'}).click();
	await expect(panel.getByRole('button', {name: 'Modifier'})).toBeVisible();
	expect(backend.requestsTo('PUT', /\/artifacts\/a1$/)[0].body).toEqual({title: 'Courrier de refus', content: '# Courrier de refus\n\nMadame,'});

	await panel.getByRole('button', {name: 'Fermer le panneau des documents'}).click();
	await expect(panel).toHaveCount(0);
	await page.getByRole('button', {name: 'Documents (1)'}).click();
	await expect(panel).toBeVisible();
	await expect(panel.getByText('Madame,')).toBeVisible();
});
