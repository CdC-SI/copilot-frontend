/** Format d'export (`GET …/artifacts/{id}/export?format=`) : `docx` / `pdf` pour un document, `pptx` pour une présentation. */
export type ArtifactFormat = 'docx' | 'pdf' | 'pptx';

/** Type d'artefact d'une présentation (F24) ; les autres sont des documents Markdown. */
export const PRESENTATION = 'presentation';

/**
 * Artefact d'une conversation : document Markdown produit par ZIA, modifiable par l'utilisateur (F4a), ou présentation
 * (F24a), dont le contenu est le plan JSON des diapositives.
 */
export interface Artifact {
	id: string;
	type: string;
	title: string;
	/** Absent de la liste, présent à la lecture. */
	content?: string;
	createdAt: string;
	updatedAt: string;
}

/** Diapositive du plan d'une présentation (champs vides omis par le backend). */
export interface PresentationSlide {
	layout: string;
	title: string;
	subtitle?: string;
	bullets?: string[];
	secondColumn?: string[];
	notes?: string;
}

/** Outils qui créent ou modifient un artefact : leur succès rafraîchit le panneau Artefacts. */
export const ARTIFACT_TOOLS: ReadonlySet<string> = new Set(['create_document', 'edit_document', 'create_presentation', 'edit_presentation']);

/**
 * Diapositives du plan d'une présentation ; liste vide si le plan est illisible (une diapositive sans titre rend tout le
 * plan illisible : l'écarter décalerait la numérotation du backend).
 */
export function presentationSlides(content: string | undefined): PresentationSlide[] {
	try {
		const slides = (JSON.parse(content ?? '') as {slides?: unknown}).slides;
		const valid = Array.isArray(slides) && slides.every(slide => typeof (slide as PresentationSlide)?.title === 'string');
		return valid ? (slides as PresentationSlide[]) : [];
	} catch {
		return [];
	}
}

/** Nom du fichier exporté (ou du brouillon d'e-mail, F25d) : caractères interdits remplacés, 100 caractères au plus (comme le backend). */
export function artifactFileName(title: string, format: ArtifactFormat | 'eml'): string {
	const name = title
		// eslint-disable-next-line no-control-regex
		.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
		.trim()
		.slice(0, 100)
		.trim();
	return `${name || 'document'}.${format}`;
}
