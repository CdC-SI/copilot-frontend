/** Cycle de vie d'une tâche longue (F8) : `QUEUED → RUNNING → SUCCEEDED | FAILED | CANCELLED`. */
export type TaskStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';

/** Type des tâches de traduction d'une pièce jointe (F7). */
export const TRANSLATION_TASK = 'translation';

/** Outils de l'assistant qui lancent une tâche de fond : un appel réussi déclenche le suivi de « Mes tâches ». */
export const TASK_TOOLS: ReadonlySet<string> = new Set(['translate_file']);

/** Résultat d'une traduction : fichier traduit, ajouté aux pièces jointes de la conversation. */
export interface TranslationResult {
	attachmentId: number;
	filename: string;
}

/**
 * Tâche longue de l'utilisateur (`/api/tasks`) ; `error` : message d'échec à afficher ; `result` : seulement dans le
 * détail (`GET /api/tasks/{id}`), propre au type.
 */
export interface BackgroundTask {
	id: string;
	type: string;
	title: string;
	status: TaskStatus;
	conversationId?: string;
	error?: string;
	result?: unknown;
	createdAt: string;
	startedAt?: string;
	finishedAt?: string;
	seen: boolean;
}
