import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import {aUser} from '../src/testing/fixtures';

const error = (status: number, code: string) => ({status, json: {STATUS: status, MESSAGE: code, PATH: '/api/users/me/email'}});

test.describe('Adresse e-mail de l’utilisateur', () => {
	test('sans la fonctionnalité MAIL, pas d’accès à l’adresse e-mail', async ({page}) => {
		await new ChatPage(page).open();

		await expect(page.getByRole('button', {name: 'Mon adresse e-mail'})).toHaveCount(0);
	});

	test('valide l’adresse proposée avec le code reçu, erreurs comprises', async ({page, backend}) => {
		backend.user = aUser({features: ['DOSSIER', 'MAIL']});
		const requested: string[] = [];
		const codes: string[] = [];
		await backend.on('GET', '/users/me/email', () => ({json: {email: 'anna.muster@zas.admin.ch', verified: false, pending: false}}));
		await backend.on('POST', '/users/me/email', request => {
			const {email} = request.postDataJSON() as {email: string};
			requested.push(email);
			return requested.length > 1 ? error(429, 'CODE_RESEND_DELAY') : {status: 202, json: {email, verified: false, pending: true}};
		});
		await backend.on('POST', '/users/me/email/verify', request => {
			codes.push((request.postDataJSON() as {code: string}).code);
			return codes.length === 1 ? error(400, 'CODE_INVALID') : {json: {email: 'anna.muster@zas.admin.ch', verified: true, pending: false}};
		});
		await new ChatPage(page).open();

		await page.getByRole('button', {name: 'Mon adresse e-mail'}).click();
		const dialog = page.getByRole('dialog', {name: 'Mon adresse e-mail'});
		await expect(dialog.getByRole('textbox', {name: 'Adresse e-mail'})).toHaveValue('anna.muster@zas.admin.ch');
		await dialog.getByRole('button', {name: 'Envoyer le code'}).click();

		await expect(dialog).toContainText('Un code de validation a été envoyé à anna.muster@zas.admin.ch.');
		await dialog.getByRole('button', {name: 'Renvoyer le code'}).click();
		await expect(dialog.getByRole('alert')).toHaveText(/Veuillez patienter une minute/);

		const code = dialog.getByRole('textbox', {name: 'Code de validation'});
		await code.fill('111111');
		await code.press('Enter');
		await expect(dialog.getByRole('alert')).toHaveText('Code incorrect.');
		await code.fill('123456');
		await dialog.getByRole('button', {name: 'Valider'}).click();

		await expect(dialog.getByRole('status')).toHaveText('Votre adresse e-mail est validée.');
		await expect(dialog.getByRole('button', {name: 'Modifier l’adresse'})).toBeVisible();
		expect(requested).toEqual(['anna.muster@zas.admin.ch', 'anna.muster@zas.admin.ch']);
		expect(codes).toEqual(['111111', '123456']);
		await expect(page.locator('ob-alert, .ob-notification')).toHaveCount(0);

		await dialog.getByRole('button', {name: 'Fermer'}).click();
		await expect(dialog).toBeHidden();
	});
});
