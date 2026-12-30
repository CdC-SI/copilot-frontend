import {Component, EventEmitter, Input, Output, WritableSignal, signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {FormControl, FormGroup} from '@angular/forms';
import {MatIcon} from '@angular/material/icon';
import {By} from '@angular/platform-browser';
import {provideTranslateService} from '@ngx-translate/core';
import {ObButtonDirective, ObIconButtonDirective} from '@oblique/oblique';
import {Subject, of} from 'rxjs';
import {ActionSuggestionsComponent} from '../../shared/components/action-suggestions/action-suggestions.component';
import {AutocompleteInputComponent} from '../../shared/components/autocomplete-input/autocomplete-input.component';
import {DynamicFormComponent} from '../../shared/components/dynamic-form/dynamic-form.component';
import {ChatStore} from '../chat.store';
import {DossierStore} from '../dossier/dossier.store';
import {ContentPanelStore} from '../content-panel/content-panel.store';
import {ChatAttachmentsComponent} from './chat-attachments/chat-attachments.component';
import {ChatComposerComponent} from './chat-composer.component';

@Component({selector: 'mat-icon', template: ''})
class MatIconStubComponent {
	@Input() svgIcon: string;
}

@Component({selector: 'zco-dynamic-form', template: ''})
class DynamicFormStubComponent {
	@Input() def: unknown;
	@Input() form: FormGroup;
	@Output() readonly submitted = new EventEmitter<void>();
	@Output() readonly closeForm = new EventEmitter<void>();
}

@Component({selector: 'zco-action-suggestions', template: ''})
class ActionSuggestionsStubComponent {
	@Input() suggestions: unknown[];
	@Output() readonly actionSelected = new EventEmitter<string>();
}

@Component({selector: 'zco-chat-attachments', template: ''})
class ChatAttachmentsStubComponent {}

describe('ChatComposerComponent', () => {
	let fixture: ComponentFixture<ChatComposerComponent>;
	let store: ReturnType<typeof createStore>;
	let content: {count: WritableSignal<number>; view: WritableSignal<string | null>; openList: jest.Mock};
	let dossier: {
		active: ReturnType<typeof signal<boolean>>;
		opening: ReturnType<typeof signal<boolean>>;
		openError: ReturnType<typeof signal<string | null>>;
		attach: jest.Mock;
	};

	const createStore = () => ({
		activeForm: signal<{def: unknown; group: FormGroup} | null>(null),
		isRegistered: signal(true),
		canUseDossiers: signal(true),
		suggestions: signal([{text: 'Calculer', action: 'calc'}]),
		isGenerating: signal(false),
		isStopping: signal(false),
		canSend: signal(true),
		isUploading: signal(false),
		optionService: signal(() => of([])),
		searchCtrl: new FormControl(''),
		focusRequests: new Subject<void>(),
		optionLabel: jest.fn((option: {label: string}) => option.label),
		submitForm: jest.fn(),
		closeForm: jest.fn(),
		handleSuggestionAction: jest.fn(),
		selectOption: jest.fn(),
		setCommandMode: jest.fn(),
		addAttachments: jest.fn(),
		send: jest.fn(),
		recallQuestion: jest.fn(() => false),
		stopGeneration: jest.fn()
	});
	const el = (): HTMLElement => fixture.nativeElement;
	const action = (): HTMLButtonElement => el().querySelector('.composer-action');
	const child = <T>(type: new (...args: never[]) => T): T => fixture.debugElement.query(By.directive(type))?.componentInstance as T;
	const autocomplete = (): AutocompleteInputComponent<unknown> => child(AutocompleteInputComponent);
	const input = (): HTMLTextAreaElement => el().querySelector('ut-autocomplete-input textarea');

	beforeEach(() => {
		jest.useFakeTimers();
		store = createStore();
		content = {count: signal(0), view: signal<string | null>(null), openList: jest.fn()};
		dossier = {active: signal(false), opening: signal(false), openError: signal<string | null>(null), attach: jest.fn()};
		TestBed.configureTestingModule({
			imports: [ChatComposerComponent],
			providers: [
				provideTranslateService(),
				{provide: ChatStore, useValue: store},
				{provide: DossierStore, useValue: dossier},
				{provide: ContentPanelStore, useValue: content}
			]
		});
		// Oblique (`obButton`) observe `aria-describedby` et plante quand l'info-bulle le retire : retiré, sans incidence ici.
		TestBed.overrideComponent(ChatComposerComponent, {
			remove: {imports: [MatIcon, ObButtonDirective, ObIconButtonDirective, DynamicFormComponent, ActionSuggestionsComponent, ChatAttachmentsComponent]},
			add: {imports: [MatIconStubComponent, DynamicFormStubComponent, ActionSuggestionsStubComponent, ChatAttachmentsStubComponent]}
		});
		TestBed.overrideComponent(AutocompleteInputComponent, {remove: {imports: [MatIcon]}, add: {imports: [MatIconStubComponent]}});
		fixture = TestBed.createComponent(ChatComposerComponent);
		fixture.detectChanges();
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	it('donne le focus à la saisie au premier rendu', () => {
		jest.runOnlyPendingTimers();

		expect(document.activeElement).toBe(input());
	});

	it('ne vole pas le focus d’un autre champ', () => {
		const other = document.body.appendChild(document.createElement('textarea'));
		other.focus();

		store.focusRequests.next();
		jest.runOnlyPendingTimers();

		expect(document.activeElement).toBe(other);
		other.remove();
	});

	it('reprend le focus à la fin de la réponse', () => {
		jest.runOnlyPendingTimers();
		input().blur();
		store.isGenerating.set(true);
		fixture.detectChanges();
		jest.runOnlyPendingTimers();
		expect(document.activeElement).not.toBe(input());

		store.isGenerating.set(false);
		fixture.detectChanges();
		jest.runOnlyPendingTimers();

		expect(document.activeElement).toBe(input());
	});

	it('rappelle une question sur ↑ / ↓ et bloque alors le déplacement du curseur', () => {
		const up = new KeyboardEvent('keydown', {key: 'ArrowUp', cancelable: true});
		const down = new KeyboardEvent('keydown', {key: 'ArrowDown', cancelable: true});
		store.recallQuestion.mockReturnValueOnce(true);

		autocomplete().historyKey.emit({direction: 'previous', atEdge: true, event: up});
		autocomplete().historyKey.emit({direction: 'next', atEdge: false, event: down});

		expect(store.recallQuestion.mock.calls).toEqual([
			['previous', true],
			['next', false]
		]);
		expect(up.defaultPrevented).toBe(true);
		expect(down.defaultPrevented).toBe(false);
	});

	it('envoie la question et relaie les événements de la saisie', () => {
		action().click();
		autocomplete().optionSelected.emit({label: 'FAQ'});
		autocomplete().inputChange.emit('/cmd');
		const files = [new File(['x'], 'a.pdf')];
		autocomplete().attachmentsSelected.emit(files);
		autocomplete().submitMessage.emit();

		expect(action().type).toBe('submit');
		expect(store.send).toHaveBeenCalledTimes(2);
		expect(store.selectOption).toHaveBeenCalledWith({label: 'FAQ'});
		expect(store.setCommandMode).toHaveBeenCalledWith('/cmd');
		expect(store.addAttachments).toHaveBeenCalledWith(files);
		expect(autocomplete().optionLabelFn({label: 'Option'})).toBe('Option');
	});

	it('désactive l’envoi quand la question n’est pas envoyable', () => {
		store.canSend.set(false);
		fixture.detectChanges();

		expect(action().disabled).toBe(true);
	});

	it('remplace l’envoi par Stop pendant la génération, désactivé pendant l’arrêt', () => {
		store.isGenerating.set(true);
		fixture.detectChanges();

		action().click();
		expect(action().type).toBe('button');
		expect(action().getAttribute('aria-label')).toBe('chat.generation.stop');
		expect(store.stopGeneration).toHaveBeenCalled();

		store.isStopping.set(true);
		fixture.detectChanges();
		expect(action().disabled).toBe(true);
		expect(action().getAttribute('aria-label')).toBe('chat.generation.stopping');
	});

	it('propose les suggestions aux utilisateurs inscrits', () => {
		child(ActionSuggestionsStubComponent).actionSelected.emit('calc');
		expect(store.handleSuggestionAction).toHaveBeenCalledWith('calc');
		expect(child(ActionSuggestionsStubComponent).suggestions).toEqual([{text: 'Calculer', action: 'calc'}]);

		store.isRegistered.set(false);
		fixture.detectChanges();
		expect(child(ActionSuggestionsStubComponent)).toBeUndefined();
	});

	it('donne le focus au premier champ du formulaire dynamique qui remplace la saisie', () => {
		jest.runOnlyPendingTimers();
		store.activeForm.set({def: {}, group: new FormGroup({})});
		fixture.detectChanges();
		const field = fixture.nativeElement.querySelector('zco-dynamic-form').appendChild(document.createElement('input'));
		(document.activeElement as HTMLElement).blur();

		store.focusRequests.next();
		jest.runOnlyPendingTimers();

		expect(document.activeElement).toBe(field);
	});

	it('un formulaire dynamique remplace la saisie et les suggestions, pièces jointes conservées', () => {
		const group = new FormGroup({});
		store.activeForm.set({def: {title: 'Form'}, group});
		fixture.detectChanges();

		const form = child(DynamicFormStubComponent);
		form.submitted.emit();
		form.closeForm.emit();

		expect(form.form).toBe(group);
		expect(store.submitForm).toHaveBeenCalled();
		expect(store.closeForm).toHaveBeenCalled();
		expect(autocomplete()).toBeUndefined();
		expect(child(ActionSuggestionsStubComponent)).toBeUndefined();
		expect(child(ChatAttachmentsStubComponent)).toBeDefined();
	});

	it('propose d’ouvrir le contenu de la conversation tant que son panneau est fermé', () => {
		const shortcut = (): HTMLButtonElement | null => el().querySelector('.content-chip');
		expect(shortcut()).toBeNull();

		content.count.set(2);
		fixture.detectChanges();
		shortcut().click();
		expect(content.openList).toHaveBeenCalled();
		expect(shortcut().textContent.trim()).toBe('contentPanel.open');

		content.view.set('artifacts');
		fixture.detectChanges();
		// Masqué, pas retiré : le panneau lui rend le focus à sa fermeture.
		expect(shortcut().closest<HTMLElement>('.dossier-detected').hidden).toBe(true);
	});

	describe('NAVS détecté', () => {
		const chip = (): HTMLButtonElement => el().querySelector('.dossier-detected-chip');
		const type = (text: string): void => {
			store.searchCtrl.setValue(text);
			fixture.detectChanges();
		};

		it('propose d’épingler le dossier du NAVS valide saisi, la question conservée', () => {
			expect(chip()).toBeNull();

			type('Rente de 756 1234 5678 97 ?');
			chip().click();

			expect(chip().textContent.trim()).toBe('dossier.detected');
			expect(dossier.attach).toHaveBeenCalledWith('756.1234.5678.97', expect.any(Function));
			expect(store.searchCtrl.value).toBe('Rente de 756 1234 5678 97 ?');
		});

		it('rend le focus à la question une fois le dossier épinglé', () => {
			jest.runOnlyPendingTimers();
			type('756.1234.5678.97');
			chip().focus();
			chip().click();

			(dossier.attach.mock.calls[0] as [string, () => void])[1]();
			fixture.detectChanges();
			jest.runOnlyPendingTimers();

			expect(document.activeElement).toBe(input());
		});

		it('ignore un épinglage abouti après la fermeture de la page', () => {
			type('756.1234.5678.97');
			chip().click();
			fixture.destroy();

			expect(() => (dossier.attach.mock.calls[0] as [string, () => void])[1]()).not.toThrow();
		});

		it('bloque l’envoi pendant l’épinglage du dossier', () => {
			dossier.opening.set(true);
			fixture.detectChanges();

			autocomplete().submitMessage.emit();
			expect(action().disabled).toBe(true);
			expect(store.send).not.toHaveBeenCalled();

			dossier.opening.set(false);
			fixture.detectChanges();
			autocomplete().submitMessage.emit();
			expect(store.send).toHaveBeenCalledTimes(1);
		});

		it('ne propose rien pour un NAVS invalide, en mode Dossier, sous un formulaire ou sans accès aux dossiers', () => {
			type('756.1234.5678.98');
			expect(chip()).toBeNull();

			type('756.1234.5678.97');
			dossier.active.set(true);
			fixture.detectChanges();
			expect(chip()).toBeNull();

			dossier.active.set(false);
			store.activeForm.set({def: {}, group: new FormGroup({})});
			fixture.detectChanges();
			expect(chip()).toBeNull();

			store.activeForm.set(null);
			store.canUseDossiers.set(false);
			fixture.detectChanges();
			expect(chip()).toBeNull();
		});

		it('désactive la proposition pendant l’épinglage et en signale l’échec', () => {
			type('756.1234.5678.97');
			dossier.opening.set(true);
			dossier.openError.set('unavailable');
			fixture.detectChanges();

			expect(chip().disabled).toBe(true);
			expect(el().querySelector('[role="alert"]').textContent.trim()).toBe('dossier.save.unavailable');
		});

		it('désactive la proposition pendant l’envoi d’une pièce jointe (conversation pas encore fixée)', () => {
			type('756.1234.5678.97');
			store.isUploading.set(true);
			fixture.detectChanges();

			expect(chip().disabled).toBe(true);
		});
	});
});
