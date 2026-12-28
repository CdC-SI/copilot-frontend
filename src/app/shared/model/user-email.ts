import {HttpErrorResponse} from '@angular/common/http';

/**
 * Adresse e-mail de l'utilisateur (F25a, `/api/users/me/email`) : `email` est l'adresse validée (`verified`), celle en
 * attente de validation (`pending`, un code à 6 chiffres lui a été envoyé), ou une suggestion à proposer.
 */
export interface UserEmailStatus {
	email: string | null;
	verified: boolean;
	pending: boolean;
}

/** Format d'adresse e-mail accepté côté client (contrôle de base ; le backend valide le domaine). */
export const EMAIL_ADDRESS_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export const isEmailAddress = (value: string): boolean => EMAIL_ADDRESS_PATTERN.test(value);

/** Codes d'erreur (`MESSAGE`) des routes de l'adresse e-mail, traduits par `mail.address.errors.<code>`. */
export const USER_EMAIL_ERROR_CODES = [
	'EMAIL_INVALID',
	'EMAIL_DOMAIN_NOT_ALLOWED',
	'EMAIL_ALREADY_VERIFIED',
	'CODE_RESEND_DELAY',
	'MAIL_SEND_FAILED',
	'CODE_NONE',
	'CODE_EXPIRED',
	'CODE_INVALID',
	'CODE_ATTEMPTS_EXCEEDED',
	'MAIL_DISABLED',
	'USER_NOT_FOUND'
] as const;

/** Clé de traduction d'une erreur des routes de l'adresse e-mail ; message générique pour un code inconnu. */
export function userEmailErrorKey(error: unknown): string {
	const code = error instanceof HttpErrorResponse ? (error.error as {MESSAGE?: unknown} | null)?.MESSAGE : undefined;
	return (USER_EMAIL_ERROR_CODES as readonly unknown[]).includes(code) ? `mail.address.errors.${code as string}` : 'mail.address.errors.generic';
}
