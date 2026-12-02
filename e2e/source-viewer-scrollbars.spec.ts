import {expect, test} from './support/mock-backend';
import {ChatPage} from './support/chat-page';
import {textPdf} from './support/pdf';
import {streamEvents} from '../src/testing/stream-events';
import {MessageSource} from '../src/app/shared/model/chat-history';

// Chromium headless masque les barres de défilement : sans elles, leur largeur n'est jamais retranchée.
test.use({launchOptions: {args: ['--no-proxy-server'], ignoreDefaultArgs: ['--hide-scrollbars']}});

test.describe('Panneau des sources, barres de défilement classiques', () => {
	const guide: Partial<MessageSource> = {documentId: 'chunk-1', type: 'FILE', link: 'directives/guide-avs.pdf', pageNumber: '2'};
	const excerpt = 'Le delai de recours est de 30 jours.';

	test.slow();

	test('seule la page du PDF défile, verticalement : ni le panneau, ni en largeur', async ({page, backend}) => {
		backend.reply(
			streamEvents.start(),
			streamEvents.citation(1, guide),
			streamEvents.text('Le délai est de 30 jours [^1].'),
			streamEvents.source({...guide, citation: 1}),
			streamEvents.done()
		);
		backend.sourceViews.set('chunk-1', {
			id: 'chunk-1',
			origin: 'DOCUMENT',
			display: 'PDF',
			title: 'guide-avs.pdf',
			pageNumber: '2',
			subsection: '2.1 Délais',
			excerpt,
			excerptTruncated: false,
			fileAvailable: true
		});
		backend.sourceFiles.set('chunk-1', {body: textPdf(['Introduction', excerpt, 'Annexe']), contentType: 'application/pdf'});
		await page.setViewportSize({width: 1440, height: 800});
		const chat = new ChatPage(page);
		await chat.open();
		await chat.ask('Quel est le délai ?');
		await chat.timeline.getByRole('button', {name: 'Source 1 : guide-avs.pdf'}).click();

		const viewer = page.locator('zco-source-viewer-panel');
		await expect(viewer.getByRole('toolbar')).toContainText('Page 2 sur 3', {timeout: 30_000});
		await expect(viewer.locator('.textLayer .highlight').first()).toBeVisible();

		const overflow = (selector: string): Promise<{x: number; y: number}> =>
			viewer.locator(selector).evaluate(element => ({x: element.scrollWidth - element.clientWidth, y: element.scrollHeight - element.clientHeight}));
		expect(await overflow('.viewer-body')).toEqual({x: 0, y: 0});
		expect((await overflow('.pdf-scroll')).x).toBe(0);
	});
});
