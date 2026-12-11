/** Cycle de vie d'une tâche longue (F8) : `QUEUED → RUNNING → SUCCEEDED | FAILED | CANCELLED`. */
export type TaskStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';

/** Tâche longue de l'utilisateur (`/api/tasks`) ; `error` : message d'échec à afficher. */
export interface BackgroundTask {
	id: string;
	type: string;
	title: string;
	status: TaskStatus;
	conversationId?: string;
	error?: string;
	createdAt: string;
	startedAt?: string;
	finishedAt?: string;
	seen: boolean;
}
