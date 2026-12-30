import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import {streamEvents} from '../src/testing/stream-events';

test.describe('Étapes d’outils', () => {
	test('affiche les appels d’outils en cours puis leur résultat, repliés sous un résumé à la fin de la réponse', async ({page, backend}) => {
		const stream = await backend.manualStream();
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Quel est le délai de recours ?');

		await stream.send(streamEvents.start(), streamEvents.toolCall('t1', 'search_social_insurance_documentation', {query: 'délai de recours'}));
		const steps = chat.toolSteps(chat.answers.last());
		const search = steps.getByRole('listitem').filter({hasText: 'Recherche dans la documentation'});
		await expect(search).toContainText('en cours');
		// Une seule étape : pas de résumé repliable.
		await expect(steps.getByRole('button', {name: /étapes/})).toHaveCount(0);

		await stream.send(streamEvents.toolResult('t1', 'search_social_insurance_documentation', 'ok', 3));
		await expect(search).toContainText('terminé');
		await expect(search).toContainText('3 documents');

		await stream.send(streamEvents.toolCall('t2', 'get_documents', {ids: ['d1', 'd2']}));
		const summary = steps.getByRole('button', {name: '2 étapes'});
		await expect(summary).toHaveAttribute('aria-expanded', 'true');
		const reading = steps.getByRole('listitem').filter({hasText: 'Lecture de documents'});
		await expect(reading).toContainText('en cours');

		await stream.send(
			streamEvents.toolResult('t2', 'get_documents', 'no_result'),
			streamEvents.text('Le délai de recours est de 30 jours.'),
			streamEvents.done()
		);
		await stream.close();

		await expect(chat.answers.last()).toContainText('Le délai de recours est de 30 jours.');
		// Réponse terminée : la liste se replie derrière le résumé.
		await expect(summary).toHaveAttribute('aria-expanded', 'false');
		await expect(steps.getByRole('listitem')).toHaveCount(0);

		await summary.click();
		await expect(summary).toHaveAttribute('aria-expanded', 'true');
		await expect(steps.getByRole('listitem')).toHaveCount(2);
		await expect(reading).toContainText('aucun résultat');
	});

	test('une étape restée en cours est annulée à la fin de la réponse', async ({page, backend}) => {
		backend.reply(streamEvents.start(), streamEvents.toolCall('t1', 'custom_lookup'), streamEvents.text('Réponse sans résultat d’outil.'), streamEvents.done());
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Question');

		const step = chat.toolSteps(chat.answers.last()).getByRole('listitem');
		await expect(step).toContainText('Outil « custom_lookup »');
		await expect(step).toContainText('annulé');
	});
});

test.describe('Approbation d’un outil', () => {
	const tool = 'Lecture d’une pièce jointe';

	test('autoriser envoie la décision au backend, puis l’étape reprend jusqu’à son résultat', async ({page, backend}) => {
		const stream = await backend.manualStream();
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Résume le contrat joint');

		await stream.send(streamEvents.start(), streamEvents.approvalRequired('t1', 'ap-1', 'get_attachment_content', {attachment: 'contrat.pdf'}));
		const steps = chat.toolSteps(chat.answers.last());
		await expect(steps.getByRole('listitem')).toContainText('en attente d’autorisation');
		const card = steps.getByRole('region', {name: 'Autorisation requise'});
		await expect(card).toContainText(`L’assistant souhaite utiliser l’outil « ${tool} ».`);
		await expect(card.getByRole('definition')).toHaveText('contrat.pdf');
		await expect(card).toContainText(/Expire dans \d+ s/);

		await card.getByRole('button', {name: `Autoriser l’outil « ${tool} »`}).click();

		await expect(card.getByRole('status')).toHaveText('Autorisé');
		await expect(card.getByRole('button')).toHaveCount(0);
		const [{conversationId}] = await stream.requests();
		expect(backend.approvalDecisions).toEqual([{conversationId, approvalId: 'ap-1', decision: 'APPROVE'}]);

		await stream.send(streamEvents.toolResult('t1', 'get_attachment_content', 'ok', 1));
		await expect(steps.getByRole('listitem')).toContainText('terminé');
		await stream.send(streamEvents.text('Le contrat prévoit un préavis de 3 mois.'), streamEvents.done());
		await stream.close();

		await expect(chat.answers.last()).toContainText('Le contrat prévoit un préavis de 3 mois.');
		// Réponse terminée : la carte d'approbation disparaît, l'étape reste affichée.
		await expect(card).toBeHidden();
		await expect(steps.getByRole('listitem')).toContainText('terminé');
	});

	test('refuser envoie la décision et l’étape passe à « refusé »', async ({page, backend}) => {
		const stream = await backend.manualStream();
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Résume le contrat joint');

		await stream.send(streamEvents.start(), streamEvents.approvalRequired('t1', 'ap-2', 'get_attachment_content'));
		const steps = chat.toolSteps(chat.answers.last());
		const card = steps.getByRole('region', {name: 'Autorisation requise'});
		await card.getByRole('button', {name: `Refuser l’outil « ${tool} »`}).click();

		await expect(card.getByRole('status')).toHaveText('Refusé');
		expect(backend.approvalDecisions).toEqual([expect.objectContaining({approvalId: 'ap-2', decision: 'REJECT'})]);

		await stream.send(streamEvents.toolResult('t1', 'get_attachment_content', 'rejected'));
		await expect(steps.getByRole('listitem')).toContainText('refusé');
	});

	test('documents d’un assuré : autorisation pour la conversation, puis liste des documents en tableau', async ({page, backend}) => {
		const documentsTool = 'Documents du dossier (GED)';
		const stream = await backend.manualStream();
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Quels documents pour 756.1234.5678.97 ?');

		await stream.send(
			streamEvents.start(),
			streamEvents.approvalRequired('t1', 'ap-4', 'list_insured_documents', {navs: '7561234567897'}, {conversationGrantAllowed: true})
		);
		const steps = chat.toolSteps(chat.answers.last());
		await expect(steps.getByRole('listitem')).toContainText(documentsTool);
		const card = steps.getByRole('region', {name: 'Autorisation requise'});
		await expect(card).toContainText(`L’assistant souhaite utiliser l’outil « ${documentsTool} ».`);
		await expect(card.getByRole('definition')).toHaveText('756.1234.5678.97');
		await expect(card.getByRole('button')).toHaveCount(3);

		await card.getByRole('button', {name: `Autoriser l’outil « ${documentsTool} » pour toute la conversation`}).click();

		await expect(card.getByRole('status')).toHaveText('Autorisé pour cette conversation');
		expect(backend.approvalDecisions).toEqual([expect.objectContaining({approvalId: 'ap-4', decision: 'APPROVE_FOR_CONVERSATION'})]);

		await stream.send(
			streamEvents.toolResult('t1', 'list_insured_documents'),
			streamEvents.text('| Date | Titre |\n|---|---|\n| 2024-03-01 | Décision de rente |\n| 2023-11-15 | Demande AI |\n'),
			streamEvents.done()
		);
		await stream.close();

		const table = chat.answers.last().getByRole('table');
		await expect(table.getByRole('columnheader')).toHaveText(['Date', 'Titre']);
		await expect(table.getByRole('row')).toHaveCount(3);
		await expect(steps.getByRole('listitem')).toContainText('terminé');
	});

	test('sans autorisation possible pour la conversation, seuls Refuser et Autoriser sont proposés', async ({page, backend}) => {
		const stream = await backend.manualStream();
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Résume le contrat joint');

		await stream.send(streamEvents.start(), streamEvents.approvalRequired('t1', 'ap-5', 'get_attachment_content'));
		const card = chat.toolSteps(chat.answers.last()).getByRole('region', {name: 'Autorisation requise'});
		await expect(card.getByRole('button')).toHaveCount(2);
		await expect(card.getByRole('button', {name: /pour toute la conversation/})).toHaveCount(0);
	});

	test('une demande inconnue du backend (404) est signalée expirée ou déjà traitée', async ({page, backend}) => {
		backend.approvalStatus = 404;
		const stream = await backend.manualStream();
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Résume le contrat joint');

		await stream.send(streamEvents.start(), streamEvents.approvalRequired('t1', 'ap-3', 'get_attachment_content'));
		const card = chat.toolSteps(chat.answers.last()).getByRole('region', {name: 'Autorisation requise'});
		await card.getByRole('button', {name: `Autoriser l’outil « ${tool} »`}).click();

		await expect(card.getByRole('status')).toHaveText('Demande expirée ou déjà traitée');
		expect(backend.approvalDecisions).toHaveLength(1);
	});

	test('envoi d’un e-mail : le brouillon est modifiable et envoyé avec la décision', async ({page, backend}) => {
		await backend.on('GET', '/users/me/email', () => ({json: {email: 'anne.dupont@zas.admin.ch', verified: true, pending: false}}));
		const stream = await backend.manualStream();
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Envoie le résumé à Anna');

		const draft = {to: ['anna.muster@zas.admin.ch'], subject: 'Rente AVS', body: 'Bonjour,\n\nVoici le résumé.', attachments: [{filename: 'decision.pdf'}]};
		await stream.send(streamEvents.start(), streamEvents.approvalRequired('t1', 'ap-6', 'send_email', draft, {editable: true}));
		const steps = chat.toolSteps(chat.answers.last());
		await expect(steps.getByRole('listitem')).toContainText('Envoi d’un e-mail');
		const card = steps.getByRole('region', {name: 'Autorisation requise'});
		await expect(card).toContainText('L’assistant a préparé cet e-mail.');
		await expect(card.getByRole('button', {name: /Autoriser/})).toHaveCount(0);
		const send = card.getByRole('button', {name: 'Envoyer', exact: true});

		const to = card.getByRole('textbox', {name: 'À', exact: true});
		const cc = card.getByRole('textbox', {name: 'Cc', exact: true});
		await to.fill('pas-une-adresse');
		await to.press('Enter');
		await expect(card.getByRole('alert')).toHaveText('Adresse e-mail invalide : pas-une-adresse');
		await to.fill('');
		await cc.fill('b@zas.admin.ch');
		await cc.press('Enter');
		await card.getByRole('button', {name: 'Retirer decision.pdf'}).click();
		const subject = card.getByRole('textbox', {name: 'Objet'});
		await subject.fill('');
		await expect(send).toBeDisabled();
		await subject.fill('Rente AVS : décision');
		await send.click();

		await expect(card.getByRole('status')).toHaveText('Autorisé');
		const [{conversationId}] = await stream.requests();
		expect(backend.approvalDecisions).toEqual([
			{
				conversationId,
				approvalId: 'ap-6',
				decision: 'APPROVE',
				arguments: {...draft, cc: ['b@zas.admin.ch'], subject: 'Rente AVS : décision', attachments: []}
			}
		]);

		await stream.send(streamEvents.toolResult('t1', 'send_email'));
		await expect(steps.getByRole('listitem')).toContainText('terminé');
	});

	test('e-mail ouvert dans Outlook : sans adresse validée ni destinataire, le .eml est téléchargé puis la demande tranchée', async ({page, backend}) => {
		await backend.on('GET', '/users/me/email', () => ({json: {email: null, verified: false, pending: false}}));
		const drafts: unknown[] = [];
		await backend.on('POST', /\/zia\/api\/conversations\/[^/]+\/mail\/draft$/, request => {
			drafts.push(request.postDataJSON());
			return {body: Buffer.from('X-Unsent: 1\r\nSubject: Rente AVS\r\n\r\nBonjour'), contentType: 'message/rfc822'};
		});
		const stream = await backend.manualStream();
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Prépare un mail pour la liste AVS');

		const draft = {to: [] as string[], subject: 'Rente AVS', body: 'Bonjour'};
		await stream.send(streamEvents.start(), streamEvents.approvalRequired('t1', 'ap-8', 'send_email', draft, {editable: true}));
		const steps = chat.toolSteps(chat.answers.last());
		const card = steps.getByRole('region', {name: 'Autorisation requise'});
		await expect(card.getByRole('button', {name: 'Valider mon adresse pour envoyer'})).toBeVisible();
		await expect(card.getByRole('button', {name: 'Envoyer', exact: true})).toHaveCount(0);

		const download = page.waitForEvent('download');
		await card.getByRole('button', {name: 'Ouvrir dans Outlook'}).click();
		expect((await download).suggestedFilename()).toBe('Rente AVS.eml');

		await expect(card.getByRole('status')).toHaveText('Brouillon ouvert dans Outlook : envoyez-le depuis votre messagerie');
		const expected = {...draft, cc: [] as string[], attachments: [] as unknown[]};
		expect(drafts).toEqual([expected]);
		expect(backend.approvalDecisions).toEqual([expect.objectContaining({approvalId: 'ap-8', decision: 'DRAFT', arguments: expected})]);

		await stream.send(streamEvents.toolResult('t1', 'send_email', 'drafted'));
		await expect(steps.getByRole('listitem')).toContainText('ouvert dans Outlook');
	});

	test('envoi d’un e-mail : Annuler refuse l’envoi', async ({page, backend}) => {
		const stream = await backend.manualStream();
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Envoie le résumé à Anna');

		const draft = {to: ['anna.muster@zas.admin.ch'], subject: 'Rente AVS', body: 'Bonjour'};
		await stream.send(streamEvents.start(), streamEvents.approvalRequired('t1', 'ap-7', 'send_email', draft, {editable: true}));
		const card = chat.toolSteps(chat.answers.last()).getByRole('region', {name: 'Autorisation requise'});
		await card.getByRole('button', {name: 'Annuler'}).click();

		await expect(card.getByRole('status')).toHaveText('Refusé');
		expect(backend.approvalDecisions).toEqual([expect.objectContaining({approvalId: 'ap-7', decision: 'REJECT'})]);
		expect(backend.approvalDecisions[0].arguments).toBeUndefined();
	});
});

// Les routes du chat et des sources sont toutes simulées : aucune requête de ce type ne doit tomber dans le filet générique.
test.afterEach(({backend}) => expect(backend.unexpected.filter(request => /conversations|documents/.test(request))).toEqual([]));
