import {QuestionHistory} from './question-history';

describe('QuestionHistory', () => {
	const questions = ['Troisième', 'Deuxième', 'Première'];
	let history: QuestionHistory;

	beforeEach(() => (history = new QuestionHistory()));

	it('remonte les questions, la plus récente d’abord, puis s’arrête à la plus ancienne', () => {
		expect(history.navigate('previous', questions, '')).toBe('Troisième');
		expect(history.navigate('previous', questions, 'Troisième')).toBe('Deuxième');
		expect(history.navigate('previous', questions, 'Deuxième')).toBe('Première');
		expect(history.navigate('previous', questions, 'Première')).toBeNull();
	});

	it('redescend jusqu’au brouillon, restauré, puis s’arrête', () => {
		history.navigate('previous', questions, 'Mon brouillon');
		history.navigate('previous', questions, 'Troisième');

		expect(history.navigate('next', questions, 'Deuxième')).toBe('Troisième');
		expect(history.navigate('next', questions, 'Troisième')).toBe('Mon brouillon');
		expect(history.navigate('next', questions, 'Mon brouillon')).toBeNull();
	});

	it('hors parcours, ne rappelle rien si le curseur n’est pas en bout de saisie ; pendant le parcours, continue', () => {
		expect(history.navigate('previous', questions, 'ligne 1\nligne 2', false)).toBeNull();
		expect(history.navigate('previous', questions, 'ligne 1\nligne 2')).toBe('Troisième');
		expect(history.navigate('previous', questions, 'Troisième', false)).toBe('Deuxième');
		expect(history.navigate('next', questions, 'Deuxième', false)).toBe('Troisième');
	});

	it('ne fait rien sans question posée', () => {
		expect(history.navigate('previous', [], 'texte')).toBeNull();
		expect(history.navigate('next', [], 'texte')).toBeNull();
	});

	it('repart du texte saisi s’il a été modifié, ou après une remise à zéro', () => {
		history.navigate('previous', questions, '');
		history.navigate('previous', questions, 'Troisième');

		expect(history.navigate('previous', questions, 'Deuxième modifiée')).toBe('Troisième');
		expect(history.navigate('next', questions, 'Troisième')).toBe('Deuxième modifiée');

		history.navigate('previous', questions, 'Deuxième modifiée');
		history.reset();
		expect(history.navigate('next', questions, 'Troisième')).toBeNull();
	});
});
