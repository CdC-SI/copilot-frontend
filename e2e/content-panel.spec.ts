import {Locator, Page} from '@playwright/test';
import {expect, test} from './support/mock-backend';
import {AttachmentFile, ChatPage} from './support/chat-page';
import {textPdf} from './support/pdf';
import {anAttachmentDto, anAttachmentUploadResponse} from '../src/testing/fixtures';
import {answerTurn, streamEvents} from '../src/testing/stream-events';
import {MessageSource} from '../src/app/shared/model/chat-history';

/**
 * Panneau « Contenu » (F31) : liste des documents, des pièces jointes envoyées et des sources d'une réponse ; chaque
 * élément s'ouvre dans le panneau, avec précédent / suivant, retour à la liste et fermeture rendant le focus.
 */
test.describe('Panneau Contenu', () => {
	const contentPanel = (page: Page): Locator => page.getByRole('complementary', {name: 'Contenu de la conversation'});
	const viewer = (page: Page): Locator => page.locator('zco-source-viewer-panel');

	test.slow();

	test('une pièce jointe envoyée quitte le composer et se lit depuis le panneau', async ({page, backend}) => {
		const note: AttachmentFile = {name: 'note.pdf', mimeType: 'application/pdf', buffer: textPdf(['Note de service'])};
		const contract: AttachmentFile = {name: 'contrat.txt', mimeType: 'text/plain', buffer: Buffer.alloc(2_000, 'a')};
		backend.attachmentReplies.push(
			{json: anAttachmentUploadResponse('c-att', [anAttachmentDto({id: 7, filename: 'note.pdf'})])},
			{json: anAttachmentUploadResponse('c-att', [anAttachmentDto({id: 8, filename: 'contrat.txt'})])}
		);
		await backend.on('GET', '/conversations/c-att/attachments/7', () => ({body: textPdf(['Note de service']), contentType: 'application/pdf'}));
		backend.reply(...answerTurn('Voici le résumé.', {conversationId: 'c-att'}));
		const chat = new ChatPage(page);
		await chat.open();
		await chat.attach(note);
		await expect(chat.attachments.filter({hasText: 'note.pdf'})).toContainText('PDF');
		await chat.attach(contract);
		await expect(chat.attachments.filter({hasText: 'contrat.txt'})).toContainText('TXT');

		await chat.ask('Résume les pièces jointes');
		await expect(chat.answers.last()).toContainText('Voici le résumé.');
		await expect(chat.attachments).toHaveCount(0);

		const shortcut = page.getByRole('button', {name: 'Contenu (2)'});
		await shortcut.click();
		const list = contentPanel(page);
		await expect(list.getByRole('heading', {level: 2})).toBeFocused();
		await expect(list.getByRole('heading', {level: 3, name: /Pièces jointes/})).toBeVisible();
		await list.getByRole('button', {name: /^note\.pdf/}).click();

		await expect(viewer(page).getByRole('heading', {level: 2})).toContainText('note.pdf');
		await expect(viewer(page).getByRole('toolbar')).toContainText('Page 1 sur 1', {timeout: 30_000});
		await expect(viewer(page).locator('.textLayer')).toContainText('Note de service');
		await viewer(page).getByRole('button', {name: 'Source suivante'}).click();
		await expect(viewer(page).getByRole('heading', {level: 2})).toContainText('contrat.txt');
		await expect(viewer(page).getByRole('button', {name: 'Télécharger'})).toBeVisible();

		await viewer(page).getByRole('button', {name: 'Retour au contenu'}).click();
		await expect(viewer(page)).toBeHidden();
		await expect(list.getByRole('button', {name: /^contrat\.txt/})).toBeFocused();

		await page.keyboard.press('Escape');
		await expect(list).toBeHidden();
		await expect(shortcut).toBeFocused();
	});

	test('les sources d’une réponse se parcourent depuis la liste', async ({page, backend}) => {
		const guide: Partial<MessageSource> = {documentId: 'chunk-1', type: 'FILE', link: 'directives/guide-avs.pdf', pageNumber: '2'};
		const memento: Partial<MessageSource> = {documentId: 'chunk-2', type: 'URL', link: 'https://www.ahv-iv.ch/fr/memento.pdf'};
		backend.reply(
			streamEvents.start(),
			streamEvents.citation(1, guide),
			streamEvents.text('Le délai est de 30 jours [^1]'),
			streamEvents.citation(2, memento),
			streamEvents.text(', voir le mémento [^2].'),
			streamEvents.source({...guide, citation: 1}),
			streamEvents.source({...memento, citation: 2}),
			streamEvents.done()
		);
		for (const [id, title] of [
			['chunk-1', 'guide-avs.pdf'],
			['chunk-2', 'Mémento AVS']
		]) {
			backend.sourceViews.set(id, {
				id,
				origin: 'DOCUMENT',
				display: 'EXCERPT',
				title,
				excerpt: `Extrait de ${title}`,
				excerptTruncated: false,
				fileAvailable: false
			});
		}
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Quel est le délai ?');

		await chat.timeline.getByRole('button', {name: 'Source 1 : guide-avs.pdf'}).click();
		await expect(viewer(page).getByRole('heading', {level: 2})).toContainText('guide-avs.pdf');
		await viewer(page).getByRole('button', {name: 'Retour au contenu'}).click();

		const list = contentPanel(page);
		await expect(list).toContainText('En réponse à : « Quel est le délai ? »');
		await expect(list.getByRole('heading', {level: 3, name: /Documents/})).toHaveCount(0);
		await list.getByRole('button', {name: /memento\.pdf/}).click();
		await expect(viewer(page).getByRole('heading', {level: 2})).toContainText('Mémento AVS');
		await expect(viewer(page)).toContainText('2 / 2');
		await viewer(page).getByRole('button', {name: 'Retour au contenu'}).click();
		await expect(list.getByRole('button', {name: /memento\.pdf/})).toBeFocused();

		// Liste atteinte par « Retour » : à la fermeture, le focus revient à la saisie.
		await list.getByRole('button', {name: 'Fermer le panneau'}).click();
		await expect(list).toBeHidden();
		await expect(chat.composer).toBeFocused();
	});
});

// Les routes du chat et des sources sont toutes simulées : aucune requête de ce type ne doit tomber dans le filet générique.
test.afterEach(({backend}) => expect(backend.unexpected.filter(request => /conversations|documents/.test(request))).toEqual([]));
