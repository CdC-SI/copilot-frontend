import {readFile} from 'node:fs/promises';
import {Locator} from '@playwright/test';
import {expect, test} from './support/mock-backend';
import {AdminPage} from './support/admin-page';
import {aUser} from '../src/testing/fixtures';
import {Role} from '../src/app/shared/model/user';
import type {SourceLanguage} from '../src/app/shared/model/source-language';
import {MockCollection} from './support/mock-rest';

const path = '/translation/source-languages';
const spanish: SourceLanguage = {code: 'es', validatedOn: '2026-01-15', remark: 'Testé sur des décisions AI'};

test.describe('Administration des langues sources validées', () => {
	let languages: MockCollection<SourceLanguage>;
	let admin: AdminPage;
	let table: Locator;

	test.beforeEach(async ({page, backend}) => {
		backend.user = aUser({roles: [Role.USER, Role.ADMIN]});
		languages = await backend.collection(path, 'code', [{...spanish}]);
		admin = new AdminPage(page);
		await admin.open();
		const panel = await admin.openPanel('Langues sources validées');
		table = panel.getByRole('table', {name: 'Liste des langues sources validées'});
	});

	test('liste les langues et en ajoute une', async ({page, backend}) => {
		await expect(table.getByRole('columnheader')).toHaveText(['Langue', 'Validée le', 'Remarque', 'Actions']);
		await expect(admin.row(table, 'Espagnol (es)')).toContainText('15.01.2026');

		await page.getByRole('button', {name: 'Ajouter une langue'}).click();
		const create = admin.dialog('Ajouter une langue source validée');
		await create.getByRole('combobox', {name: 'Langue'}).click();
		await expect(page.getByRole('option', {name: 'Italien (it)'})).toBeVisible();
		await expect(page.getByRole('option', {name: 'Espagnol (es)'})).toHaveCount(0);
		await page.getByRole('option', {name: 'Italien (it)'}).click();
		await create.getByRole('textbox', {name: 'Validée le'}).fill('01.02.2026');
		await create.getByRole('button', {name: 'Créer'}).click();

		await expect(page.getByText('Langue source ajoutée avec succès')).toBeVisible();
		await expect(admin.row(table, 'Italien (it)')).toContainText('01.02.2026');
		expect(backend.requestsTo('POST', path)).toEqual([expect.objectContaining({body: {code: 'it', validatedOn: '2026-02-01', remark: null}})]);
	});

	test('modifie une langue sans changer son code', async ({page}) => {
		await admin.rowAction(admin.row(table, 'Espagnol (es)'), 'Modifier').click();
		const edit = admin.dialog('Modifier la langue source validée');
		await expect(edit.getByRole('combobox', {name: 'Langue'})).toHaveAttribute('aria-disabled', 'true');
		await edit.getByRole('textbox', {name: 'Remarque'}).fill('Relu par le service de traduction');
		await edit.getByRole('button', {name: 'Enregistrer'}).click();

		await expect(page.getByText('Langue source mise à jour avec succès')).toBeVisible();
		await expect(admin.row(table, 'Espagnol (es)')).toContainText('Relu par le service de traduction');
		expect(languages.find('es')).toEqual({code: 'es', validatedOn: '2026-01-15', remark: 'Relu par le service de traduction'});
	});

	test('retire une langue après confirmation', async ({page, backend}) => {
		await admin.rowAction(admin.row(table, 'Espagnol (es)'), 'Supprimer').click();
		await admin.dialog('Retirer la langue source').getByRole('button', {name: 'Confirmer'}).click();

		await expect(page.getByText('Langue source retirée avec succès')).toBeVisible();
		await expect(table).toContainText('Aucune langue source validée');
		expect(backend.requestsTo('DELETE', /^\/translation\/source-languages\//).map(request => request.path)).toEqual([`${path}/es`]);
	});

	test('signale une langue ajoutée entre-temps par un autre administrateur', async ({page, backend}) => {
		await backend.on('POST', path, () => ({status: 409, json: {MESSAGE: 'CONFLICT'}}));

		await page.getByRole('button', {name: 'Ajouter une langue'}).click();
		const create = admin.dialog('Ajouter une langue source validée');
		await create.getByRole('combobox', {name: 'Langue'}).click();
		await page.getByRole('option', {name: 'Italien (it)'}).click();
		await create.getByRole('textbox', {name: 'Validée le'}).fill('01.02.2026');
		await create.getByRole('button', {name: 'Créer'}).click();

		await expect(page.getByText('Cette langue figure déjà dans la liste des langues sources validées')).toBeVisible();
	});

	test('exporte la liste en JSON et l’importe dans un autre environnement', async ({page, backend}) => {
		const download = page.waitForEvent('download');
		await page.getByRole('button', {name: 'Exporter'}).click();
		const file = await download;
		expect(file.suggestedFilename()).toBe('zia-langues-sources.json');
		const exported = JSON.parse(await readFile(await file.path(), 'utf-8')) as SourceLanguage[];
		expect(exported).toEqual([spanish]);

		const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', {name: 'Importer'}).click()]);
		await chooser.setFiles({
			name: 'zia-langues-sources.json',
			mimeType: 'application/json',
			buffer: Buffer.from(JSON.stringify([...exported, {code: 'it', validatedOn: '2026-02-01', remark: null}]))
		});

		await expect(page.getByText('Import : 1 langue(s) ajoutée(s) ou mise(s) à jour')).toBeVisible();
		await expect(admin.row(table, 'Italien (it)')).toContainText('01.02.2026');
		expect(backend.requestsTo('POST', path)).toEqual([expect.objectContaining({body: {code: 'it', validatedOn: '2026-02-01', remark: null}})]);
		expect(backend.requestsTo('PUT', /^\/translation\/source-languages\//)).toEqual([]);
	});
});

test('l’aide liste les langues sources validées', async ({page, backend}) => {
	await backend.collection(path, 'code', [{...spanish}]);

	await page.goto('/tips');

	const section = page.locator('section').filter({has: page.getByRole('heading', {name: 'Traduction : langues sources validées'})});
	await expect(section.getByRole('listitem')).toHaveText(['Espagnol · validée le 15.01.2026 Testé sur des décisions AI']);
});

test.afterEach(({backend}) => expect(backend.unexpected.filter(request => request.includes(path))).toEqual([]));
