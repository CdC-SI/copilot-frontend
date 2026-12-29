import {HistoryDirection} from '../shared/components/autocomplete-input/autocomplete-input.component';

/**
 * Parcours des questions déjà posées depuis la saisie (F32), comme dans un terminal : ↑ remonte vers les plus anciennes,
 * ↓ redescend jusqu'au brouillon, restauré tel qu'il était. Modifier le texte affiché, envoyer ou changer de
 * conversation (`reset`) repart du brouillon.
 */
export class QuestionHistory {
	/** Rang de la question affichée (0 : la plus récente), -1 : brouillon. */
	private index = -1;
	private draft = '';
	private shown: string | null = null;

	/**
	 * Hors parcours, seul un curseur en bout de saisie (`atEdge`) rappelle une question ; pendant le parcours (question
	 * rappelée non modifiée), chaque flèche passe à la suivante.
	 * @param questions questions de la conversation, la plus récente d'abord
	 * @param current texte de la saisie
	 * @returns le texte à afficher, ou `null` si rien ne change (bout de l'historique, curseur hors du bout)
	 */
	navigate(direction: HistoryDirection, questions: string[], current: string, atEdge = true): string | null {
		if (this.shown !== null && current !== this.shown) this.reset();
		if (this.shown === null && !atEdge) return null;
		const index = this.index + (direction === 'previous' ? 1 : -1);
		if (index < -1 || index >= questions.length) return null;
		if (this.index === -1) this.draft = current;
		this.index = index;
		this.shown = index === -1 ? null : questions[index];
		return this.shown ?? this.draft;
	}

	reset(): void {
		this.index = -1;
		this.draft = '';
		this.shown = null;
	}
}
