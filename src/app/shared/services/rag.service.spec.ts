import {TestBed} from '@angular/core/testing';
import {of} from 'rxjs';
import {ConfigurationService} from '../../core/app-configuration/configuration.service';
import {ChatStreamEvent} from '../model/chat-stream-event';
import {Language} from '../model/answer';
import {RagService} from './rag.service';
import {SseClientService} from './sse-client.service';

describe('RagService', () => {
	let service: RagService;
	let post: jest.Mock;
	let get: jest.Mock;

	beforeEach(() => {
		post = jest.fn(() => of({event: 'start', data: '{"messageId":"g1"}'}, {event: 'inconnu', data: '{}'}, {event: 'text_delta', data: '{"text":"Bonjour"}'}));
		get = jest.fn(() => of({event: 'text_delta', data: '{"text":"suite"}', id: '5'}));
		TestBed.configureTestingModule({
			providers: [
				{provide: SseClientService, useValue: {post, get}},
				{provide: ConfigurationService, useValue: {backendApi: (path: string) => `/zia/api${path}`}}
			]
		});
		service = TestBed.inject(RagService);
	});

	it('type les événements du flux et ignore les types inconnus', () => {
		const events: ChatStreamEvent[] = [];

		service.process({query: 'Question'}).subscribe(event => events.push(event));

		expect(events).toEqual([
			{type: 'start', data: {messageId: 'g1'}},
			{type: 'text_delta', data: {text: 'Bonjour'}}
		]);
	});

	it('envoie la question et les seuls paramètres renseignés', () => {
		service.process({query: 'Question', language: Language.FR, conversationId: 'c1', workspace: undefined, replaceMessageId: 'a1'}).subscribe();

		const [url, form] = post.mock.calls[0] as [string, FormData];
		expect(url).toBe('/zia/api/conversations');
		expect(Object.fromEntries(form.entries())).toEqual({query: 'Question', language: Language.FR, conversationId: 'c1', replaceMessageId: 'a1'});
	});

	it('transmet l’espace de travail choisi', () => {
		service.process({query: 'Q', workspace: 'AVS'}).subscribe();

		const form = post.mock.calls[0][1] as FormData;
		expect(form.get('workspace')).toBe('AVS');
		expect(form.has('language')).toBe(false);
	});

	it('reprend le flux d’une génération après le dernier événement reçu (T6)', () => {
		const events: ChatStreamEvent[] = [];

		service.resume('c1', 'g1', '4').subscribe(event => events.push(event));
		service.resume('c1', 'g1').subscribe();

		expect(get).toHaveBeenNthCalledWith(1, '/zia/api/conversations/c1/generations/g1/events', {'Last-Event-ID': '4'});
		expect(get).toHaveBeenNthCalledWith(2, '/zia/api/conversations/c1/generations/g1/events', {});
		expect(events).toEqual([{type: 'text_delta', data: {text: 'suite'}, id: '5'}]);
	});
});
