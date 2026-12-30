import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatDialog} from '@angular/material/dialog';
import {provideTranslateService} from '@ngx-translate/core';
import {Subject, of} from 'rxjs';
import {provideTestIcons} from '../../../../../testing/shared-components';
import {SEND_EMAIL_TOOL} from '../../../model/mail-draft';
import {ToolApproval, ToolApprovalDecision, ToolStep, ToolStepStatus} from '../../../model/tool-step';
import {MailDraftsService} from '../../../services/mail-drafts.service';
import {UserMailService} from '../../../services/user-mail.service';
import {UserEmailStatus} from '../../../model/user-email';
import {ToolApprovalCardComponent} from './tool-approval-card.component';

/** Adresse de l'utilisateur (validée ou non) et dialogue « Mon adresse e-mail », simulés. */
const mailProviders = (verified = true) => {
	const statusChanges = new Subject<UserEmailStatus>();
	const userMail = {status: jest.fn(() => of({email: 'anne.dupont@zas.admin.ch', verified, pending: false})), statusChanges};
	const dialog = {open: jest.fn()};
	return {
		userMail,
		statusChanges,
		dialog,
		providers: [
			{provide: UserMailService, useValue: userMail},
			{provide: MatDialog, useValue: dialog}
		]
	};
};

describe('ToolApprovalCardComponent', () => {
	const NOW = Date.parse('2030-01-01T00:00:00Z');
	const step = (patch: Partial<ToolStep> = {}): ToolStep => ({
		id: 't1',
		name: 'get_attachment_content',
		arguments: {attachmentId: 'a1', maxChars: 2000},
		status: 'awaiting_approval',
		approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z'},
		...patch
	});

	const create = (value: ToolStep) => {
		TestBed.overrideTemplate(ToolApprovalCardComponent, '');
		const fixture = TestBed.createComponent(ToolApprovalCardComponent);
		fixture.componentRef.setInput('step', value);
		return fixture;
	};

	beforeEach(() => {
		jest.useFakeTimers({now: NOW});
		TestBed.configureTestingModule({providers: mailProviders().providers});
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	it('décompte le temps restant puis passe à « expirée » à l’échéance', () => {
		const card = create(step()).componentInstance;

		expect(card.state()).toBe('pending');
		expect(card.secondsLeft()).toBe(30);
		expect(card.args()).toEqual([
			{key: 'attachmentId', value: 'a1'},
			{key: 'maxChars', value: '2000'}
		]);

		jest.advanceTimersByTime(10_000);
		expect(card.secondsLeft()).toBe(20);

		jest.advanceTimersByTime(20_000);
		expect(card.state()).toBe('expired');
	});

	it('n’émet la décision que tant que la demande est en attente', () => {
		const fixture = create(step());
		const decided = jest.fn();
		fixture.componentInstance.decided.subscribe(decided);

		fixture.componentInstance.decide('APPROVE');
		fixture.componentRef.setInput('step', step({approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', decision: 'APPROVE', sending: true}}));
		fixture.componentInstance.decide('REJECT');

		expect(decided).toHaveBeenCalledTimes(1);
		expect(decided).toHaveBeenCalledWith({decision: 'APPROVE'});
		expect(fixture.componentInstance.state()).toBe('sending');
	});

	it.each([
		[{approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', decision: 'APPROVE'}}, 'approved'],
		[{approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', decision: 'APPROVE_FOR_CONVERSATION'}}, 'approved'],
		[{approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', decision: 'REJECT'}}, 'rejected'],
		[{approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', unavailable: true}}, 'unavailable'],
		[{status: 'ok'}, 'approved'],
		[{status: 'running'}, 'approved'],
		[{status: 'expired'}, 'expired'],
		[{status: 'cancelled'}, 'cancelled'],
		[{status: 'drafted'}, 'drafted'],
		[{approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', decision: 'DRAFT'}}, 'drafted'],
		[{status: 'expired', approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', decision: 'APPROVE', sending: true}}, 'expired'],
		[{status: 'rejected', approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', unavailable: true}}, 'rejected'],
		[{status: 'ok', approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', decision: 'APPROVE', sending: true}}, 'approved']
	] as [Partial<ToolStep>, string][])('affiche l’état final %j → %s', (patch, state) => {
		expect(create(step(patch)).componentInstance.state()).toBe(state);
	});

	it.each([
		[undefined, false],
		[false, false],
		[true, true]
	])('autorisation pour la conversation acceptée par le backend : %s → proposée : %s', (allowed, expected) => {
		const card = create(step({approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', conversationGrantAllowed: allowed}})).componentInstance;
		expect(card.conversationGrantAllowed()).toBe(expected);
	});

	it.each([
		['APPROVE', 'awaiting_approval', 'chat.tools.approval.outcome.approved'],
		['APPROVE_FOR_CONVERSATION', 'awaiting_approval', 'chat.tools.approval.outcome.approved-for-conversation'],
		['APPROVE_FOR_CONVERSATION', 'ok', 'chat.tools.approval.outcome.approved-for-conversation'],
		['APPROVE_FOR_CONVERSATION', 'expired', 'chat.tools.approval.outcome.expired'],
		['DRAFT', 'drafted', 'chat.tools.approval.outcome.drafted']
	] as [ToolApprovalDecision, ToolStepStatus, string][])('décision %s, étape %s → %s', (decision, status, key) => {
		const card = create(step({status, approval: {approvalId: 'ap1', expiresAt: '2030-01-01T00:00:30Z', decision}})).componentInstance;
		expect(card.outcomeKey()).toBe(key);
	});

	it('formate le NAVS des arguments', () => {
		const card = create(step({name: 'list_insured_documents', arguments: {navs: '7561234567897'}})).componentInstance;
		expect(card.args()).toEqual([{key: 'navs', value: '756.1234.5678.97'}]);
	});

	it('affiche le document et la page de reprise de la lecture d’un document du dossier', () => {
		const card = create(step({name: 'read_insured_document', arguments: {externalId: 'doc-42', fromPage: 3}})).componentInstance;
		expect(card.labelKey()).toBe('chat.tools.name.read_insured_document');
		expect(card.args()).toEqual([
			{key: 'externalId', value: 'doc-42'},
			{key: 'fromPage', value: '3'}
		]);
	});
});

describe('ToolApprovalCardComponent (brouillon d’e-mail modifiable)', () => {
	let fixture: ComponentFixture<ToolApprovalCardComponent>;
	let decided: jest.Mock;
	let mail: ReturnType<typeof mailProviders>;
	const args = {to: ['anna.muster@zas.admin.ch'], subject: 'Rente AVS', body: 'Bonjour', attachments: [{filename: 'decision.pdf'}]};
	const step = (patch: Partial<ToolApproval> = {}, name = SEND_EMAIL_TOOL): ToolStep => ({
		id: 't1',
		name,
		arguments: args,
		status: 'awaiting_approval',
		approval: {approvalId: 'ap1', expiresAt: '2099-01-01T00:00:00Z', editable: true, conversationGrantAllowed: true, ...patch}
	});
	const el = (): HTMLElement => fixture.nativeElement;
	const buttons = (): HTMLButtonElement[] => Array.from(el().querySelectorAll<HTMLButtonElement>('.tool-approval-actions button'));
	const subject = (): HTMLInputElement => el().querySelector<HTMLInputElement>('zco-mail-draft-editor input[required]');
	const render = (value: ToolStep): void => {
		fixture.componentRef.setInput('step', value);
		fixture.detectChanges();
	};

	const configure = (verified: boolean): void => {
		mail = mailProviders(verified);
		TestBed.configureTestingModule({imports: [ToolApprovalCardComponent], providers: [provideTranslateService(), provideTestIcons(), ...mail.providers]});
	};

	beforeEach(() => {
		configure(true);
		fixture = TestBed.createComponent(ToolApprovalCardComponent);
		decided = jest.fn();
		fixture.componentInstance.decided.subscribe(decided);
	});

	it('affiche l’éditeur, sans autorisation pour la conversation, et envoie le brouillon modifié', () => {
		render(step());
		expect(el().querySelector('.tool-approval-args')).toBeNull();
		expect(buttons().map(button => button.textContent.trim())).toEqual(['chat.tools.mail.cancel', 'chat.tools.mail.send', 'chat.tools.mail.open-in-outlook']);

		subject().value = 'Rente AVS : décision';
		subject().dispatchEvent(new Event('input'));
		fixture.detectChanges();
		buttons()[1].click();

		expect(decided).toHaveBeenCalledWith({
			decision: 'APPROVE',
			arguments: {...args, cc: [], subject: 'Rente AVS : décision'}
		});
	});

	it('ignore les valeurs absentes ou mal typées des arguments', () => {
		const attachments = [
			{artifactId: 'a1', format: 'PDF'},
			{artifactId: 'a2'},
			{artifactId: 'a3', filename: 'autre.pdf'},
			{artifactId: ' ', filename: 'x.pdf'},
			null,
			'x.pdf'
		];
		render({...step(), arguments: {to: ['a@zas.admin.ch', 3], cc: 'b@zas.admin.ch', subject: 7, attachments}});

		expect(fixture.componentInstance['mailDraft']()).toEqual({
			to: ['a@zas.admin.ch'],
			cc: [],
			subject: '',
			body: '',
			attachments: [{artifactId: 'a1', format: 'pdf'}, {artifactId: 'a2'}, {artifactId: 'a3'}, {filename: 'x.pdf'}, {invalid: '"x.pdf"'}]
		});
		expect(buttons()[1].disabled).toBe(true);
	});

	it('retrouve le brouillon modifié après la destruction de la carte (changement de conversation), jusqu’à la décision', () => {
		const value = step({approvalId: 'ap-draft'});
		render(value);
		subject().value = 'Modifié';
		subject().dispatchEvent(new Event('input'));
		fixture.detectChanges();
		fixture.destroy();

		fixture = TestBed.createComponent(ToolApprovalCardComponent);
		render(value);
		expect(subject().value).toBe('Modifié');

		render({...value, status: 'rejected'});
		fixture.destroy();
		fixture = TestBed.createComponent(ToolApprovalCardComponent);
		render(value);
		expect(subject().value).toBe('Rente AVS');
	});

	it('Envoyer ajoute la saisie restaurée non encore validée, ou la refuse sans envoyer', () => {
		const drafts = TestBed.inject(MailDraftsService);
		const draft = {...args, cc: [] as string[]};
		drafts.set('ap-pending', {draft, pending: {to: '', cc: 'x'}, rejected: {to: null, cc: null}});
		render(step({approvalId: 'ap-pending'}));

		buttons()[1].click();
		fixture.detectChanges();
		expect(decided).not.toHaveBeenCalled();
		expect(el().querySelector('[role="alert"]').textContent).toContain('chat.tools.mail.invalid');

		drafts.set('ap-pending2', {draft, pending: {to: '', cc: 'b@zas.admin.ch'}, rejected: {to: null, cc: null}});
		fixture.destroy();
		fixture = TestBed.createComponent(ToolApprovalCardComponent);
		fixture.componentInstance.decided.subscribe(decided);
		render(step({approvalId: 'ap-pending2'}));

		buttons()[1].click();
		expect(decided).toHaveBeenCalledWith({decision: 'APPROVE', arguments: {...args, cc: ['b@zas.admin.ch']}});
	});

	it('Ouvrir dans Outlook émet DRAFT avec le brouillon, même sans destinataire « À »', () => {
		render({...step(), arguments: {...args, to: []}});
		expect(buttons()[1].disabled).toBe(true);
		expect(buttons()[2].disabled).toBe(false);

		buttons()[2].click();

		expect(decided).toHaveBeenCalledWith({decision: 'DRAFT', arguments: {...args, to: [], cc: []}});
	});

	it('Ouvrir dans Outlook est désactivé tant que le brouillon ne peut être ouvert', () => {
		render({...step(), arguments: {...args, to: ['pas-une-adresse']}});
		expect(buttons()[2].disabled).toBe(true);
		fixture.componentInstance.openInOutlook();
		expect(decided).not.toHaveBeenCalled();
	});

	it('Annuler refuse l’envoi', () => {
		render(step());
		buttons()[0].click();
		expect(decided).toHaveBeenCalledWith({decision: 'REJECT'});
	});

	it('désactive Envoyer tant que le brouillon est invalide', () => {
		render(step());
		subject().value = '';
		subject().dispatchEvent(new Event('input'));
		fixture.detectChanges();

		expect(buttons()[1].disabled).toBe(true);
		fixture.componentInstance.send();
		expect(decided).not.toHaveBeenCalled();
	});

	it('conserve les modifications quand l’étape change sans nouveaux arguments, puis masque l’éditeur une fois décidé', () => {
		const value = step();
		render(value);
		subject().value = 'Modifié';
		subject().dispatchEvent(new Event('input'));

		render({...value, approval: {...value.approval, decision: 'APPROVE', sending: true}});
		expect(subject().value).toBe('Modifié');
		expect(subject().disabled).toBe(true);
		expect(buttons().every(button => button.disabled)).toBe(true);

		render({...value, status: 'ok'});
		expect(el().querySelector('zco-mail-draft-editor')).toBeNull();
		expect(el().querySelector('.tool-approval-outcome').textContent).toBe('chat.tools.approval.outcome.approved');
	});

	it.each([
		['un autre outil', step({}, 'get_attachment_content')],
		['une approbation non modifiable', step({editable: false})]
	])('affiche la carte habituelle pour %s', (_, value) => {
		render(value);
		expect(el().querySelector('zco-mail-draft-editor')).toBeNull();
		expect(el().querySelector('.tool-approval-args')).not.toBeNull();
		expect(buttons()).toHaveLength(3);
	});
});

describe('ToolApprovalCardComponent (brouillon d’e-mail, adresse non validée)', () => {
	it('propose de valider l’adresse au lieu d’Envoyer, puis Envoyer une fois l’adresse validée (carte ou en-tête)', () => {
		const mail = mailProviders(false);
		TestBed.configureTestingModule({imports: [ToolApprovalCardComponent], providers: [provideTranslateService(), provideTestIcons(), ...mail.providers]});
		const fixture = TestBed.createComponent(ToolApprovalCardComponent);
		const decided = jest.fn();
		fixture.componentInstance.decided.subscribe(decided);
		const buttons = (): HTMLButtonElement[] => Array.from(fixture.nativeElement.querySelectorAll('.tool-approval-actions button'));
		fixture.componentRef.setInput('step', {
			id: 't1',
			name: SEND_EMAIL_TOOL,
			arguments: {to: ['anna.muster@zas.admin.ch'], subject: 'Rente', body: 'Bonjour'},
			status: 'awaiting_approval',
			approval: {approvalId: 'ap-unverified', expiresAt: '2099-01-01T00:00:00Z', editable: true}
		} satisfies ToolStep);
		fixture.detectChanges();

		expect(buttons().map(button => button.textContent.trim())).toEqual([
			'chat.tools.mail.cancel',
			'chat.tools.mail.validate-address',
			'chat.tools.mail.open-in-outlook'
		]);
		fixture.componentInstance.send();
		expect(decided).not.toHaveBeenCalled();

		buttons()[1].click();
		expect(mail.dialog.open).toHaveBeenCalled();
		mail.statusChanges.next({email: 'anne.dupont@zas.admin.ch', verified: true, pending: false});
		fixture.detectChanges();

		expect(buttons()[1].textContent.trim()).toBe('chat.tools.mail.send');
	});
});
