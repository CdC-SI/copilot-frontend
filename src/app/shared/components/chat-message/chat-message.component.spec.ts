import {ChangeDetectorRef, ElementRef, Injector, SimpleChange, runInInjectionContext} from '@angular/core';
import {ChatMessageComponent} from './chat-message.component';
import {ChatMessage, ChatMessageSource} from '../../model/chat-message';
import {MessageSource} from '../../model/chat-history';
import {SourceViewerStore} from '../source-viewer/source-viewer.store';
import {FeedbackService} from '../../services/feedback.service';
import {NotificationMock, notificationMock, provideNotificationMock} from '../../../../testing/angular';
import {rangeFromOffsets} from '../../utils/translation-range';
import {Subject, of, throwError} from 'rxjs';

/** Détection des changements, réclamée quand l'édition s'ouvre hors du gabarit (raccourci clavier). */
const changeDetector = {provide: ChangeDetectorRef, useValue: {markForCheck: jest.fn()}};
/** Services de la correction des traductions, inutilisés par ces tests. */
const correctionServices = [{provide: FeedbackService, useValue: {}}, provideNotificationMock(), changeDetector];

const createComponent = (offsetWidth: number): ChatMessageComponent =>
	runInInjectionContext(
		Injector.create({providers: [...correctionServices, {provide: ElementRef, useValue: {nativeElement: {offsetWidth}}}]}),
		() => new ChatMessageComponent()
	);

describe('ChatMessageComponent (modification de la question)', () => {
	let component: ChatMessageComponent;
	let emitted: string[];

	beforeEach(() => {
		component = createComponent(320);
		component.message = {clientId: 'c1', message: 'Question initiale', source: ChatMessageSource.USER, timestamp: new Date()};
		component.replayable = true;
		emitted = [];
		component.editQuestion.subscribe(q => emitted.push(q));
	});

	it('pré-remplit le formulaire avec la question, à la largeur de la bulle', () => {
		component.startEdit();
		expect(component.editing).toBe(true);
		expect(changeDetector.useValue.markForCheck).toHaveBeenCalled();
		expect(component.editedQuestion).toBe('Question initiale');
		expect(component.editWidth).toBe(320);
	});

	it('garde la saisie en cours si la modification est redemandée', () => {
		component.startEdit();
		component.editedQuestion = 'Question retouchée';

		component.startEdit();

		expect(component.editing).toBe(true);
		expect(component.editedQuestion).toBe('Question retouchée');
	});

	it('redonne le focus à l’éditeur déjà ouvert après le rendu', () => {
		jest.useFakeTimers();
		const focus = jest.fn();
		component.editing = true;
		component.editInput = {nativeElement: {focus}} as never;

		component.startEdit();
		expect(focus).not.toHaveBeenCalled();
		jest.runOnlyPendingTimers();

		expect(focus).toHaveBeenCalled();
		jest.useRealTimers();
	});

	it('impose une largeur minimale pour une question courte', () => {
		component = createComponent(40);
		component.message = {clientId: 'c1', message: 'Oui', source: ChatMessageSource.USER, timestamp: new Date()};
		component.replayable = true;
		component.startEdit();
		expect(component.editWidth).toBe(240);
	});

	it('expose la génération en cours et la barre d’actions selon l’état de la réponse', () => {
		component.message = {clientId: 'c1', message: '', source: ChatMessageSource.LLM, timestamp: new Date(), isCompleted: false};
		expect(component.isGenerating).toBe(true);
		expect(component.showActions).toBe(false);

		Object.assign(component.message, {isCompleted: true, interrupted: true});
		expect(component.isGenerating).toBe(false);
		expect(component.showActions).toBe(false);

		component.message.id = 'm-1';
		expect(component.showActions).toBe(true);
	});

	it('n’anime le statut d’avancement que pendant la génération', () => {
		component.message = {clientId: 'c1', message: 'Recherche…', status: 'searching', source: ChatMessageSource.LLM, timestamp: new Date(), isCompleted: false};
		expect(component.showsProgressStatus).toBe(true);

		// Flux interrompu en erreur : le statut est conservé mais la réponse est terminée.
		Object.assign(component.message, {isCompleted: true, inError: true});
		expect(component.showsProgressStatus).toBe(false);
	});

	it('émet la question modifiée, sans espaces superflus', () => {
		component.startEdit();
		component.editedQuestion = '  Nouvelle question  ';
		component.submitEdit();
		expect(emitted).toEqual(['Nouvelle question']);
		expect(component.editing).toBe(false);
	});

	it("n'émet rien si la question est vide ou inchangée", () => {
		component.startEdit();
		component.editedQuestion = '   ';
		component.submitEdit();
		expect(component.editing).toBe(true);

		component.editedQuestion = 'Question initiale';
		component.submitEdit();
		expect(emitted).toEqual([]);
		expect(component.editing).toBe(false);
	});

	it("l'annulation ferme le formulaire sans émettre", () => {
		component.startEdit();
		component.cancelEdit();
		expect(component.editing).toBe(false);
		expect(emitted).toEqual([]);
	});

	it('soumet avec Entrée, mais conserve les retours à la ligne avec Maj+Entrée', () => {
		component.startEdit();
		component.editedQuestion = 'Question envoyée';
		const enterEvent = {shiftKey: false, preventDefault: jest.fn()} as unknown as KeyboardEvent;
		component.submitEditOnEnter(enterEvent);
		expect(enterEvent.preventDefault).toHaveBeenCalled();
		expect(emitted).toEqual(['Question envoyée']);

		component.startEdit();
		const shiftEnterEvent = {shiftKey: true, preventDefault: jest.fn()} as unknown as KeyboardEvent;
		component.submitEditOnEnter(shiftEnterEvent);
		expect(shiftEnterEvent.preventDefault).not.toHaveBeenCalled();
		expect(component.editing).toBe(true);
	});

	it("n'émet pas si le message n'est plus rejouable", () => {
		component.startEdit();
		component.replayable = false;
		component.editedQuestion = 'Ancienne question';
		component.submitEdit();
		expect(emitted).toEqual([]);
		expect(component.editing).toBe(true);
	});
});

describe('ChatMessageComponent (citations)', () => {
	it('un clic sur une pastille ouvre les sources et met la source citée en évidence', () => {
		jest.useFakeTimers();
		const card = {scrollIntoView: jest.fn(), focus: jest.fn()};
		const querySelector = jest.fn().mockReturnValue(card);
		const component = runInInjectionContext(
			Injector.create({providers: [...correctionServices, {provide: ElementRef, useValue: {nativeElement: {querySelector}}}]}),
			() => new ChatMessageComponent()
		);

		component.showCitedSource(2);
		expect(component.sourcePanelOpen).toBe(true);
		expect(component.highlightedCitation).toBe(2);

		jest.runAllTimers();
		expect(querySelector).toHaveBeenCalledWith('[data-citation-source="2"]');
		expect(card.focus).toHaveBeenCalledWith({preventScroll: true});
		expect(card.scrollIntoView).toHaveBeenCalled();
		jest.useRealTimers();
	});

	it('ouvre la source citée dans le panneau de la page, avec les sources de la réponse dans l’ordre des citations', () => {
		jest.useFakeTimers();
		const card = {scrollIntoView: jest.fn(), focus: jest.fn()};
		const viewer = new SourceViewerStore();
		const open = jest.spyOn(viewer, 'open');
		const component = runInInjectionContext(
			Injector.create({
				providers: [
					...correctionServices,
					{provide: ElementRef, useValue: {nativeElement: {querySelector: () => card}}},
					{provide: SourceViewerStore, useValue: viewer}
				]
			}),
			() => new ChatMessageComponent()
		);
		const first = {type: 'FILE', link: 'a.pdf', documentId: 'chunk-a', citation: 1} as MessageSource;
		const second = {type: 'URL', link: 'https://example.ch', documentId: 'chunk-b', citation: 2} as MessageSource;
		component.message = {clientId: 'm-1', source: ChatMessageSource.LLM, sources: [second, first]} as ChatMessage;

		component.showCitedSource(2);

		expect(open).toHaveBeenCalledWith(second, [first, second], 'm-1');
		expect(viewer.target()).toEqual({kind: 'source', source: second});
		jest.runAllTimers();
		expect(card.scrollIntoView).toHaveBeenCalled();
		expect(card.focus).not.toHaveBeenCalled();
		jest.useRealTimers();
	});

	it('garde le focus sur la carte si la source citée ne peut pas être résolue', () => {
		jest.useFakeTimers();
		const card = {scrollIntoView: jest.fn(), focus: jest.fn()};
		const viewer = new SourceViewerStore();
		const component = runInInjectionContext(
			Injector.create({
				providers: [
					...correctionServices,
					{provide: ElementRef, useValue: {nativeElement: {querySelector: () => card}}},
					{provide: SourceViewerStore, useValue: viewer}
				]
			}),
			() => new ChatMessageComponent()
		);
		component.message = {source: ChatMessageSource.LLM, sources: [{type: 'URL', link: 'https://example.ch', citation: 1}]} as ChatMessage;

		component.showCitedSource(1);

		expect(viewer.isOpen()).toBe(false);
		jest.runAllTimers();
		expect(card.focus).toHaveBeenCalledWith({preventScroll: true});
		jest.useRealTimers();
	});

	it('redonne le focus à la carte à la fin du dépliement de la liste des sources', () => {
		jest.useFakeTimers();
		const card = document.createElement('div');
		card.tabIndex = -1;
		document.body.append(card);
		let focusable = false;
		const focus = jest.spyOn(card, 'focus').mockImplementation(() => {
			if (focusable) HTMLElement.prototype.focus.call(card);
		});
		const component = runInInjectionContext(
			Injector.create({providers: [...correctionServices, {provide: ElementRef, useValue: {nativeElement: {querySelector: () => card}}}]}),
			() => new ChatMessageComponent()
		);

		component.showCitedSource(1);
		jest.runAllTimers();
		expect(document.activeElement).not.toBe(card);

		focusable = true;
		component.focusPendingCitation();
		expect(document.activeElement).toBe(card);

		component.focusPendingCitation();
		expect(focus).toHaveBeenCalledTimes(2);
		card.remove();
		jest.useRealTimers();
	});

	it('transmet au panneau les sources mises à jour de la réponse qui l’a ouvert', () => {
		const viewer = new SourceViewerStore();
		const component = runInInjectionContext(
			Injector.create({
				providers: [
					...correctionServices,
					{provide: ElementRef, useValue: {nativeElement: {querySelector: (): null => null}}},
					{provide: SourceViewerStore, useValue: viewer}
				]
			}),
			() => new ChatMessageComponent()
		);
		const first = {type: 'FILE', link: 'a.pdf', documentId: 'chunk-a', citation: 1} as MessageSource;
		const second = {type: 'FILE', link: 'b.pdf', documentId: 'chunk-b', citation: 2} as MessageSource;
		component.message = {clientId: 'm-1', source: ChatMessageSource.LLM, sources: [first]} as ChatMessage;
		component.showCitedSource(1);
		expect(viewer.position().total).toBe(1);

		component.message = {clientId: 'm-1', source: ChatMessageSource.LLM, sources: [second, first]} as ChatMessage;
		component.ngOnChanges({message: new SimpleChange(undefined, component.message, false)});

		expect(viewer.position()).toEqual({current: 1, total: 2});
		expect(viewer.hasNext()).toBe(true);
	});
});

describe('ChatMessageComponent (correction d’une traduction)', () => {
	const translatedText = 'L’indemnité d’impuissance est versée dès le 1er mai. Elle est versée chaque mois.';
	let component: ChatMessageComponent;
	let injector: ReturnType<typeof Injector.create>;
	let feedbackService: {sendTranslationFeedback: jest.Mock};
	let notif: NotificationMock;
	let body: HTMLElement;
	let container: HTMLElement;

	const selectText = (text: string, from: Node = container): void => {
		const start = from.textContent.indexOf(text);
		const selection = document.getSelection();
		selection.removeAllRanges();
		selection.addRange(rangeFromOffsets(from, start, start + text.length));
		component.onMouseUp();
	};

	beforeEach(() => {
		feedbackService = {sendTranslationFeedback: jest.fn(() => of(undefined))};
		notif = notificationMock();
		injector = Injector.create({
			providers: [
				{provide: ElementRef, useValue: {nativeElement: {}}},
				{provide: FeedbackService, useValue: feedbackService},
				provideNotificationMock(notif),
				changeDetector
			]
		});
		component = runInInjectionContext(injector, () => new ChatMessageComponent());
		component.conversationId = 'c1';
		component.message = {
			clientId: 'a',
			id: 'm1',
			message: `Voici la traduction :\n\n${translatedText}`,
			source: ChatMessageSource.LLM,
			timestamp: new Date(),
			isCompleted: true,
			lang: 'fr',
			translations: [{sourceText: 'Die Hilflosenentschädigung …', translatedText, metadata: {sourceLanguage: 'Allemand', targetLanguage: 'fr'}}]
		};
		body = document.createElement('div');
		container = document.createElement('div');
		container.innerHTML = `<p>Voici la traduction :</p><p>${translatedText}</p>`;
		body.appendChild(container);
		document.body.appendChild(body);
		component.answer = new ElementRef(container);
		component.answerBody = new ElementRef(body);
		Range.prototype.getBoundingClientRect ??= () => new DOMRect(0, 0, 0, 0);
	});

	afterEach(() => {
		document.getSelection().removeAllRanges();
		body.remove();
	});

	it('propose la correction seulement si une traduction est retrouvée dans la réponse affichée', () => {
		component.answerRendered();
		expect(component.correctable()).toBe(true);

		component.message = {...component.message, translations: [{sourceText: 'x', translatedText: 'Texte reformulé par l’agent'}]};
		component.answerRendered();
		expect(component.correctable()).toBe(false);

		component.message = {...component.message, translations: undefined};
		component.answerRendered();
		expect(component.correctable()).toBe(false);
	});

	it('ouvre la correction sur un passage de la traduction, avec sa phrase, seulement en mode correction', () => {
		component.answerRendered();
		selectText('impuissance');
		expect(component.correctionTarget()).toBeNull();

		component.toggleCorrection();
		selectText('impuissance');

		expect(component.correctionTarget()).toEqual(
			expect.objectContaining({
				segment: 'impuissance',
				context: {sentence: 'L’indemnité d’impuissance est versée dès le 1er mai.', segmentOffset: 14, translationIndex: 0}
			})
		);

		component.toggleCorrection();
		expect(component.correcting()).toBe(false);
		expect(component.correctionTarget()).toBeNull();
	});

	it('signale un passage hors de la traduction et ignore un simple clic', () => {
		component.answerRendered();
		component.toggleCorrection();

		selectText('Voici');
		expect(component.correctionTarget()).toBeNull();
		expect(component.notice()).toBe('outside');

		document.getSelection().collapse(container, 0);
		component.onMouseUp();
		expect(component.correctionTarget()).toBeNull();
	});

	it('accepte une espace seule (omission), y compris au clavier au relâchement de Maj', () => {
		component.answerRendered();
		component.toggleCorrection();
		const start = container.textContent.indexOf(' chaque');
		document.getSelection().addRange(rangeFromOffsets(container, start, start + 1));

		component.onShiftUp();

		expect(component.correctionTarget()?.segment).toBe(' ');
		expect(component.correctionTarget()?.context.segmentOffset).toBe(15);
	});

	it('envoie la correction avec son contexte, la liste sous la réponse et ferme la fenêtre', () => {
		component.answerRendered();
		component.toggleCorrection();
		selectText('Elle est versée');

		component.sendCorrection({errorType: 'STYLE', correction: 'Elle est payée', comment: undefined});

		expect(feedbackService.sendTranslationFeedback).toHaveBeenCalledWith({
			conversationId: 'c1',
			messageId: 'm1',
			translationIndex: 0,
			isPositive: false,
			errorType: 'STYLE',
			segment: 'Elle est versée',
			segmentOffset: 0,
			correction: 'Elle est payée',
			comment: undefined,
			sentence: 'Elle est versée chaque mois.'
		});
		expect(notif.success).toHaveBeenCalledWith('translation-feedback.sent');
		expect(component.sentCorrections()).toEqual([{segment: 'Elle est versée', correction: 'Elle est payée', errorType: 'STYLE'}]);
		expect(component.correctionTarget()).toBeNull();
	});

	it('un envoi terminé garde la fenêtre d’un autre passage choisi entre-temps', () => {
		const response = new Subject<void>();
		feedbackService.sendTranslationFeedback.mockReturnValue(response);
		component.answerRendered();
		component.toggleCorrection();
		selectText('1er mai');
		component.sendCorrection({errorType: 'NUMBERS_NAMES', correction: '1er mars'});

		selectText('chaque mois');
		response.next();

		expect(component.sentCorrections()).toEqual([{segment: '1er mai', correction: '1er mars', errorType: 'NUMBERS_NAMES'}]);
		expect(component.correctionTarget()?.segment).toBe('chaque mois');
	});

	it('ignore une réponse arrivée après la destruction du message', () => {
		const response = new Subject<void>();
		feedbackService.sendTranslationFeedback.mockReturnValue(response);
		component.answerRendered();
		component.toggleCorrection();
		selectText('1er mai');
		component.sendCorrection({errorType: 'NUMBERS_NAMES', correction: '1er mars'});

		injector.destroy();
		response.next();

		expect(response.observed).toBe(false);
		expect(component.sentCorrections()).toEqual([]);
		expect(notif.success).not.toHaveBeenCalled();
	});

	it('refuse un passage trop long', () => {
		container.insertAdjacentHTML('beforeend', `<p>${'x'.repeat(2001)}</p>`);
		component.message = {...component.message, translations: undefined};
		component.answerRendered();
		component.startPassagePick();

		selectText('x'.repeat(2001));

		expect(component.notice()).toBe('too-long');
		expect(component.pickingPassage()).toBe(true);
	});

	describe('au clavier', () => {
		let input: HTMLInputElement;

		beforeEach(() => {
			jest.useFakeTimers();
			input = body.appendChild(document.createElement('input'));
			component.passageInput = new ElementRef(input);
			component.answerRendered();
		});

		afterEach(() => jest.useRealTimers());

		it('le passage saisi ouvre la correction, et le focus revient à la saisie à sa fermeture', () => {
			component.toggleCorrection();
			jest.runAllTimers();
			expect(document.activeElement).toBe(input);

			component.typedPassage = 'Elle  est versée';
			input.blur();
			component.chooseTypedPassage();

			expect(component.typedPassage).toBe('');
			expect(component.correctionTarget()).toEqual(
				expect.objectContaining({segment: 'Elle est versée', context: {sentence: 'Elle est versée chaque mois.', segmentOffset: 0, translationIndex: 0}})
			);
			component.closeCorrection();
			jest.runAllTimers();
			expect(component.correctionTarget()).toBeNull();
			expect(document.activeElement).toBe(input);
		});

		it('cherche le passage saisi dans la traduction seulement, et signale un passage introuvable', () => {
			component.toggleCorrection();
			component.typedPassage = 'Voici';
			component.chooseTypedPassage();

			expect(component.notice()).toBe('not-found');
			expect(component.correctionTarget()).toBeNull();
			expect(component.typedPassage).toBe('Voici');
			jest.runAllTimers();
			expect(component.notice()).toBeNull();

			component.typedPassage = '  ';
			component.chooseTypedPassage();
			expect(component.notice()).toBeNull();
		});
	});

	it('garde la fenêtre ouverte si l’envoi échoue', () => {
		feedbackService.sendTranslationFeedback.mockReturnValue(throwError(() => new Error('500')));
		component.answerRendered();
		component.toggleCorrection();
		selectText('1er mai');

		component.sendCorrection({errorType: 'NUMBERS_NAMES', correction: '1er mars'});

		expect(notif.error).toHaveBeenCalledWith('feedback.error');
		expect(component.correctionTarget()?.segment).toBe('1er mai');
		expect(component.sendingCorrection()).toBe(false);
	});

	it('surligne la traduction en mode correction et les passages corrigés, puis les retire', () => {
		const registry = new Map<string, Set<Range>>();
		const globals = globalThis as {Highlight?: unknown; CSS?: unknown};
		const jsdomCss = globals.CSS;
		globals.Highlight = class extends Set<Range> {
			priority = 0;
		};
		globals.CSS = {highlights: registry};
		try {
			component.answerRendered();
			component.toggleCorrection();
			expect([...registry.get('zco-translation-scope')].map(r => r.toString())).toEqual([translatedText]);

			selectText('impuissance');
			component.sendCorrection({errorType: 'TERMINOLOGY', correction: 'allocation pour impotent'});
			expect([...registry.get('zco-translation-sent')].map(r => r.toString())).toEqual(['impuissance']);

			component.toggleCorrection();
			expect(registry.get('zco-translation-scope').size).toBe(0);
			expect(registry.get('zco-translation-sent').size).toBe(1);

			injector.destroy();
			expect(registry.get('zco-translation-sent').size).toBe(0);
		} finally {
			delete globals.Highlight;
			globals.CSS = jsdomCss;
		}
	});
	describe('fenêtre 👍/👎 et passage', () => {
		let actions: {passagePicked: jest.Mock};
		let emitted: unknown[];

		beforeEach(() => {
			actions = {passagePicked: jest.fn()};
			component.actions = actions as never;
			emitted = [];
			component.feedback.subscribe(f => emitted.push(f));
		});

		it('sur une réponse sans traduction, rend le passage surligné n’importe où dans la réponse et remonte l’avis', () => {
			component.message = {...component.message, translations: undefined};
			component.answerRendered();
			component.startPassagePick();

			selectText('Voici');

			expect(component.pickingPassage()).toBe(false);
			expect(actions.passagePicked).toHaveBeenCalledWith(expect.objectContaining({segment: 'Voici', segmentOffset: 0}));
			component.sendFeedback({messageId: 'm1', isPositive: false, segment: 'Voici'});
			expect(emitted).toEqual([{messageId: 'm1', isPositive: false, segment: 'Voici'}]);
			expect(feedbackService.sendTranslationFeedback).not.toHaveBeenCalled();
		});

		it('sur une traduction, le passage doit être dans la traduction, et l’avis part en feedback de traduction', () => {
			component.answerRendered();
			component.startPassagePick();

			selectText('Voici');
			expect(actions.passagePicked).not.toHaveBeenCalled();
			expect(component.notice()).toBe('outside');

			component.typedPassage = 'chaque mois';
			component.chooseTypedPassage();
			const passage = actions.passagePicked.mock.calls[0][0];
			expect(passage).toEqual({
				segment: 'chaque mois',
				segmentOffset: 16,
				sentence: 'Elle est versée chaque mois.',
				translationIndex: 0
			});

			component.sendFeedback({messageId: 'm1', isPositive: true, comment: 'Clair', question: 'q', answer: 'a', ...passage});
			expect(feedbackService.sendTranslationFeedback).toHaveBeenCalledWith({
				conversationId: 'c1',
				messageId: 'm1',
				isPositive: true,
				comment: 'Clair',
				...passage
			});
			expect(notif.success).toHaveBeenCalledWith('feedback.success');
			expect(emitted).toEqual([]);
		});

		describe('avec plusieurs traductions', () => {
			beforeEach(() => {
				// La deuxième est reformulée par l'agent : introuvable, elle compte dans le rang des suivantes.
				const others = ['Traduction introuvable', 'Seconde traduction.'].map(text => ({sourceText: 'x', translatedText: text}));
				component.message = {...component.message, translations: [...component.message.translations, ...others]};
				container.insertAdjacentHTML('beforeend', '<p>Seconde traduction.</p>');
				component.answerRendered();
			});

			const sentIndexes = () => feedbackService.sendTranslationFeedback.mock.calls.map(([feedback]) => feedback.translationIndex);

			it('la correction porte sur la traduction du passage', () => {
				component.toggleCorrection();
				selectText('Seconde');
				component.sendCorrection({errorType: 'STYLE', correction: 'Deuxième'});

				expect(sentIndexes()).toEqual([2]);
			});

			it('l’avis avec passage porte sur la traduction du passage', () => {
				component.startPassagePick();
				selectText('Seconde');
				component.sendFeedback({messageId: 'm1', isPositive: true, ...actions.passagePicked.mock.calls[0][0]});

				expect(sentIndexes()).toEqual([2]);
			});

			it('l’avis sans passage porte sur chaque traduction affichée, avec une seule notification', () => {
				component.sendFeedback({messageId: 'm1', isPositive: true, comment: 'Clair'});

				expect(sentIndexes()).toEqual([0, 2]);
				expect(notif.success).toHaveBeenCalledTimes(1);
			});
		});

		it('Échap abandonne le choix : la fenêtre rouvre sans passage', () => {
			component.answerRendered();
			component.onEscape();
			expect(actions.passagePicked).not.toHaveBeenCalled();

			component.startPassagePick();
			component.onEscape();

			expect(actions.passagePicked).toHaveBeenCalledWith(null);
			expect(component.pickingPassage()).toBe(false);
		});
	});
});
