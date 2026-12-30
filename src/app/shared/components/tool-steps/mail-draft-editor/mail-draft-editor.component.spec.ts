import {TestKey} from '@angular/cdk/testing';
import {TestbedHarnessEnvironment} from '@angular/cdk/testing/testbed';
import {signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatChipGridHarness} from '@angular/material/chips/testing';
import {provideTranslateService} from '@ngx-translate/core';
import {provideTestIcons} from '../../../../../testing/shared-components';
import {ArtifactsStore} from '../../../../chat/artifacts/artifacts.store';
import {MailDraft} from '../../../model/mail-draft';
import {MailDraftEditorComponent} from './mail-draft-editor.component';

describe('MailDraftEditorComponent', () => {
	let fixture: ComponentFixture<MailDraftEditorComponent>;
	let editor: MailDraftEditorComponent;
	const draft = (patch: Partial<MailDraft> = {}): MailDraft => ({
		to: ['anna.muster@zas.admin.ch'],
		cc: [],
		subject: 'Rente AVS',
		body: 'Bonjour,\n\nVoici le résumé.',
		attachments: [],
		...patch
	});
	const el = (): HTMLElement => fixture.nativeElement;
	const alerts = (): string[] => Array.from(el().querySelectorAll('[role="alert"]')).map(alert => alert.textContent.trim());
	const grids = async (): Promise<MatChipGridHarness[]> => TestbedHarnessEnvironment.loader(fixture).getAllHarnesses(MatChipGridHarness);

	const setup = (value: MailDraft, providers: unknown[] = []): void => {
		TestBed.configureTestingModule({imports: [MailDraftEditorComponent], providers: [provideTranslateService(), provideTestIcons(), ...(providers as [])]});
		fixture = TestBed.createComponent(MailDraftEditorComponent);
		editor = fixture.componentInstance;
		fixture.componentRef.setInput('draft', value);
		fixture.detectChanges();
	};

	it('reprend le brouillon et le renvoie tel quel', () => {
		setup(draft({cc: ['b@zas.admin.ch']}));

		expect(editor.valid()).toBe(true);
		expect(editor.value()).toEqual(draft({cc: ['b@zas.admin.ch']}));
		expect(el().querySelector('textarea').value).toBe('Bonjour,\n\nVoici le résumé.');
		expect(alerts()).toEqual([]);
	});

	it('ajoute des destinataires saisis (virgule, point-virgule) sans doublon', async () => {
		setup(draft());
		const [to, cc] = await grids();

		const toInput = await to.getInput();
		await toInput.setValue('b@zas.admin.ch; anna.muster@zas.admin.ch, b@zas.admin.ch');
		await toInput.sendSeparatorKey(TestKey.ENTER);
		const ccInput = await cc.getInput();
		await ccInput.setValue('c@zas.admin.ch');
		await ccInput.sendSeparatorKey(TestKey.ENTER);

		expect(editor.to()).toEqual(['anna.muster@zas.admin.ch', 'b@zas.admin.ch']);
		expect(editor.cc()).toEqual(['c@zas.admin.ch']);
		expect(await toInput.getValue()).toBe('');
	});

	it('refuse une adresse invalide et garde la saisie pour correction', async () => {
		setup(draft());
		const toInput = await (await grids())[0].getInput();

		await toInput.setValue('b@zas.admin.ch, pas-une-adresse');
		await toInput.sendSeparatorKey(TestKey.ENTER);

		expect(editor.to()).toEqual(['anna.muster@zas.admin.ch']);
		expect(await toInput.getValue()).toBe('b@zas.admin.ch, pas-une-adresse');
		expect(alerts()).toEqual(['chat.tools.mail.invalid']);
		expect(editor.rejected()).toEqual({to: 'pas-une-adresse', cc: null});

		await toInput.setValue('b@zas.admin.ch');
		expect(editor.rejected().to).toBeNull();
		expect(alerts()).toEqual([]);
	});

	it('ignore une saisie vide', async () => {
		setup(draft());
		const toInput = await (await grids())[0].getInput();

		await toInput.setValue(' , ');
		await toInput.sendSeparatorKey(TestKey.ENTER);

		expect(editor.to()).toEqual(['anna.muster@zas.admin.ch']);
		expect(alerts()).toEqual([]);
	});

	it('retire un destinataire ; sans destinataire « À », le brouillon ne peut être envoyé mais s’ouvre dans Outlook', async () => {
		setup(draft({cc: ['b@zas.admin.ch']}));
		const [to, cc] = await grids();

		await (await cc.getRows())[0].remove();
		expect(editor.cc()).toEqual([]);
		expect(editor.valid()).toBe(true);

		await (await to.getRows())[0].remove();
		expect(editor.to()).toEqual([]);
		expect(editor.valid()).toBe(false);
		expect(editor.openable()).toBe(true);
	});

	it('signale les adresses invalides proposées par l’assistant', () => {
		setup(draft({to: ['anna.muster@zas.admin.ch', 'anna muster'], cc: ['x@']}));

		expect(editor.invalid()).toEqual({to: ['anna muster'], cc: ['x@']});
		expect(editor.valid()).toBe(false);
		expect(alerts()).toHaveLength(2);
		expect(el().querySelectorAll('mat-chip-row.invalid')).toHaveLength(2);
	});

	it.each([
		['subject', 'input'],
		['body', 'textarea']
	])('met à jour le champ %s ; vide, le brouillon est invalide', (field, selector) => {
		setup(draft());
		const input = el().querySelector<HTMLInputElement>(`${selector}[required]`);

		input.value = 'Nouveau texte';
		input.dispatchEvent(new Event('input'));
		expect(editor.value()[field as 'subject' | 'body']).toBe('Nouveau texte');

		input.value = '  ';
		input.dispatchEvent(new Event('input'));
		expect(editor.valid()).toBe(false);
	});

	it('nomme les pièces jointes (fichier, document connu ou identifiant) et permet de les retirer', async () => {
		const artifacts = signal([
			{id: 'art-1', type: 'document', title: 'Note: rente', createdAt: '', updatedAt: ''},
			{id: 'art-2', type: 'presentation', title: 'Bilan', createdAt: '', updatedAt: ''}
		]);
		setup(
			draft({
				attachments: [
					{filename: 'decision.pdf'},
					{artifactId: 'art-1', format: 'docx'},
					{artifactId: 'art-9', format: 'pdf'},
					{artifactId: 'art-1'},
					{artifactId: 'art-2'}
				]
			}),
			[{provide: ArtifactsStore, useValue: {artifacts}}]
		);
		const chips = (): string[] => Array.from(el().querySelectorAll('.attachments mat-chip')).map(chip => chip.textContent.trim());

		expect(chips()).toEqual(['decision.pdf', 'Note_ rente.docx', 'art-9 (pdf)', 'Note_ rente.docx', 'Bilan.pptx']);

		el().querySelectorAll<HTMLButtonElement>('.attachments button[matChipRemove]')[1].click();
		fixture.detectChanges();

		expect(editor.value().attachments).toEqual([
			{filename: 'decision.pdf'},
			{artifactId: 'art-9', format: 'pdf'},
			{artifactId: 'art-1'},
			{artifactId: 'art-2'}
		]);
		expect(chips()).toEqual(['decision.pdf', 'art-9 (pdf)', 'Note_ rente.docx', 'Bilan.pptx']);
	});

	it('sans panneau Documents, nomme un document par son identifiant', () => {
		setup(draft({attachments: [{artifactId: 'art-1', format: 'pptx'}]}));
		expect(editor.attachmentLabel({artifactId: 'art-1', format: 'pptx'})).toBe('art-1 (pptx)');
		expect(editor.attachmentLabel({artifactId: 'art-1'})).toBe('art-1');
	});

	it('bloque l’envoi tant qu’une saisie refusée n’est pas corrigée ou effacée', async () => {
		setup(draft());
		const ccInput = await (await grids())[1].getInput();

		await ccInput.setValue('b@zas.admin.ch, pas-une-adresse');
		await ccInput.sendSeparatorKey(TestKey.ENTER);
		expect(editor.valid()).toBe(false);

		await ccInput.setValue('');
		expect(editor.valid()).toBe(true);
	});

	it('signale une pièce jointe non reconnue et bloque l’envoi jusqu’à son retrait', () => {
		setup(draft({attachments: [{invalid: '{"format":"pdf"}'}, {filename: 'decision.pdf'}]}));

		expect(editor.valid()).toBe(false);
		expect(alerts()).toEqual(['chat.tools.mail.invalid-attachment']);
		expect(el().querySelectorAll('.attachments mat-chip.invalid')).toHaveLength(1);

		el().querySelector<HTMLButtonElement>('.attachments button[matChipRemove]').click();
		fixture.detectChanges();

		expect(editor.value().attachments).toEqual([{filename: 'decision.pdf'}]);
		expect(editor.valid()).toBe(true);
		expect(alerts()).toEqual([]);
	});

	it('retrouve la saisie en cours et son erreur pour la même approbation (changement de conversation)', async () => {
		TestBed.configureTestingModule({imports: [MailDraftEditorComponent], providers: [provideTranslateService(), provideTestIcons()]});
		const open = (): void => {
			fixture = TestBed.createComponent(MailDraftEditorComponent);
			editor = fixture.componentInstance;
			fixture.componentRef.setInput('draft', draft());
			fixture.componentRef.setInput('draftKey', 'ap1');
			fixture.detectChanges();
		};
		open();
		const ccInput = await (await grids())[1].getInput();
		await ccInput.setValue('b@zas.admin.ch, invalide');
		await ccInput.sendSeparatorKey(TestKey.ENTER);
		fixture.destroy();

		open();

		expect(await (await (await grids())[1].getInput()).getValue()).toBe('b@zas.admin.ch, invalide');
		expect(editor.rejected()).toEqual({to: null, cc: 'invalide'});
		expect(editor.valid()).toBe(false);
		expect(alerts()).toEqual(['chat.tools.mail.invalid']);
	});

	it('désactive les champs pendant l’envoi', () => {
		setup(draft());
		fixture.componentRef.setInput('disabled', true);
		fixture.detectChanges();

		expect(el().querySelector<HTMLInputElement>('input[required]').disabled).toBe(true);
		expect(el().querySelector('textarea').disabled).toBe(true);
	});
});
