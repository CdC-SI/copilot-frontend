/** Format d'export d'un document (`GET …/artifacts/{id}/export?format=`). */
export type ArtifactFormat = 'docx' | 'pdf';

/** Artefact d'une conversation (F4a) : document Markdown produit par ZIA, modifiable par l'utilisateur. */
export interface Artifact {
	id: string;
	type: string;
	title: string;
	/** Absent de la liste, présent à la lecture. */
	content?: string;
	createdAt: string;
	updatedAt: string;
}

/** Outils qui créent ou modifient un document : leur succès rafraîchit le panneau Artefacts. */
export const ARTIFACT_TOOLS: ReadonlySet<string> = new Set(['create_document', 'edit_document']);

/** Nom du fichier exporté : caractères interdits remplacés, 100 caractères au plus (comme le backend). */
export function artifactFileName(title: string, format: ArtifactFormat): string {
	const name = title
		// eslint-disable-next-line no-control-regex
		.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
		.trim()
		.slice(0, 100)
		.trim();
	return `${name || 'document'}.${format}`;
}
