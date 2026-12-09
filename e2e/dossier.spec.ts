import {Locator, Page} from '@playwright/test';
import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import {textPdf} from './support/pdf';
import type {DossierDocument} from '../src/app/shared/model/dossier';

test.describe('Panneau du dossier', () => {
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

	const panel = (page: Page): Locator => page.getByRole('complementary', {name: 'Dossier', exact: true});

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

	test('rattache un dossier par NAVS, consulte la personne et les documents, puis le retire', async ({page, backend}) => {
		const chat = new ChatPage(page);
		await chat.open();
		await page.getByRole('button', {name: 'Dossier', exact: true}).click();
		const dossier = panel(page);
		const navs = dossier.getByRole('textbox', {name: 'Numéro AVS'});

		// NAVS invalide (chiffre de contrôle) : refusé sans appel au backend.
		await navs.fill('756.1234.5678.98');
		await dossier.getByRole('button', {name: 'Ouvrir le dossier'}).click();
		await expect(dossier.getByText('Numéro AVS invalide')).toBeVisible();
		expect(backend.requestsTo('PUT', /\/dossier$/)).toHaveLength(0);

		await navs.fill('756 1234 5678 97');
		await dossier.getByRole('button', {name: 'Ouvrir le dossier'}).click();
		await expect(dossier.getByRole('note')).toHaveText('Données fictives (en développement)');
		await expect(dossier.getByText('Muster')).toBeVisible();
		await expect(dossier.getByText('01.02.1980')).toBeVisible();
		expect(backend.requestsTo('PUT', /\/dossier$/)[0].body).toEqual({navs: '756.1234.5678.97'});

		// Documents, filtrés par type.
		const documents = dossier.locator('.dossier-document');
		await expect(documents).toHaveCount(2);
		await expect(documents.first()).toContainText('04.03.2025');
		await dossier.getByRole('combobox', {name: 'Type de document'}).click();
		await page.getByRole('option', {name: 'Courrier'}).click();
		await expect(documents).toHaveCount(1);
		await expect(documents).toContainText('Courrier de la caisse');
		await expect(page.getByRole('listbox')).toBeHidden();
		await dossier.getByRole('combobox', {name: 'Type de document'}).click();
		await page.getByRole('option', {name: 'Tous les types'}).click();
		await expect(documents).toHaveCount(2);

		// Ouverture dans le panneau des sources, qui prend la place du dossier jusqu'à sa fermeture.
		await dossier
			.getByRole('button', {name: /Décision de rente/})
			.first()
			.click();
		const viewer = page.locator('zco-source-viewer-panel');
		await expect(viewer.locator('#source-viewer-title')).toHaveText('Décision de rente.pdf');
		await expect(viewer.getByText('Rente accordée')).toBeVisible();
		await expect(dossier).toBeHidden();
		await viewer.getByRole('button', {name: 'Fermer le panneau des sources'}).click();
		await expect(dossier).toBeVisible();

		// Question préparée dans la saisie, sans envoi.
		await dossier.getByRole('button', {name: 'Questionner ce document : Décision de rente'}).click();
		await expect(chat.composer).toHaveValue('À propos du document « Décision de rente » du 04.03.2025 (identifiant D-1) : ');
		await expect(chat.composer).toBeFocused();
		expect(backend.chatRequests).toHaveLength(0);

		await dossier.getByRole('button', {name: 'Retirer le dossier'}).click();
		await expect(navs).toBeVisible();
		await expect(navs).toHaveValue('');
		expect(backend.requestsTo('DELETE', /\/dossier$/)).toHaveLength(1);
		expect(backend.dossiers.size).toBe(0);
		expect(backend.unexpected.filter(request => request.includes('/dossier'))).toEqual([]);
	});
});
