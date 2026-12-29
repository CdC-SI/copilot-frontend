import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import {answerTurn} from '../src/testing/stream-events';

test.describe('Raccourcis clavier', () => {
	test('↑ / ↓ parcourent les questions de la conversation et rendent le brouillon', async ({page, backend}) => {
		backend.reply(...answerTurn('Première réponse.', {messageId: 'a1'}));
		backend.reply(...answerTurn('Seconde réponse.', {generationId: 'g2', messageId: 'a2'}));
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Délai de recours AVS ?');
		await expect(chat.answers.last()).toContainText('Première réponse.');
		await chat.ask('Et pour l’AI ?');
		await expect(chat.answers.last()).toContainText('Seconde réponse.');

		await chat.composer.fill('brouillon');
		// Curseur en fin de brouillon : ↑ le ramène d'abord au début, puis rappelle la question.
		await chat.composer.press('ArrowUp');
		await expect(chat.composer).toHaveValue('brouillon');
		await chat.composer.press('ArrowUp');
		await expect(chat.composer).toHaveValue('Et pour l’AI ?');
		await chat.composer.press('ArrowUp');
		await expect(chat.composer).toHaveValue('Délai de recours AVS ?');
		await chat.composer.press('ArrowDown');
		await expect(chat.composer).toHaveValue('Et pour l’AI ?');
		await chat.composer.press('ArrowDown');
		await expect(chat.composer).toHaveValue('brouillon');
	});

	test('modifier la dernière question, nouvelle conversation, focus et liste des raccourcis', async ({page, backend}) => {
		backend.reply(...answerTurn('Réponse sur l’AVS.', {messageId: 'a1'}));
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Délai de recours AVS ?');
		await expect(chat.answers.last()).toContainText('Réponse sur l’AVS.');

		await page.keyboard.press('Control+Shift+Backspace');
		const edit = chat.questions.last().getByRole('textbox', {name: 'Modifier la question'});
		await expect(edit).toBeFocused();
		await expect(edit).toHaveValue('Délai de recours AVS ?');

		await page.keyboard.press('Shift+Escape');
		await expect(chat.composer).toBeFocused();

		await page.keyboard.press('Control+/');
		const dialog = page.getByRole('dialog', {name: 'Raccourcis clavier'});
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText('Nouvelle conversation')).toBeVisible();
		await dialog.getByRole('button', {name: 'Fermer'}).click();
		await expect(dialog).toBeHidden();

		await page.keyboard.press('Control+Shift+O');
		await expect(chat.questions).toHaveCount(0);
		await expect(chat.composer).toBeFocused();
	});

	test('la page d’aide documente les raccourcis', async ({page}) => {
		await page.goto('/tips');

		const section = page.locator('section').filter({has: page.getByRole('heading', {name: 'Raccourcis clavier'})});
		await expect(section.getByText('Parcourir vos questions précédentes', {exact: false})).toBeVisible();
		await expect(section.locator('kbd').filter({hasText: 'Entrée'}).first()).toBeVisible();
	});
});
