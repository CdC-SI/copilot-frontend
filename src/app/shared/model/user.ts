export interface IUser {
	username: string;
	firstName?: string;
	lastName?: string;
	status: UserStatus;
	roles: Role[];
	organizations?: string[];
	internalUser: boolean;
	actions?: IUserAction[];
	/** Fonctions offertes par le backend selon le jeton Blue (`/api/users/authenticated`), ex. `DOSSIER`. */
	features?: string[];
}

/** Fonction « dossiers des assurés » : rôle Gaime dans le jeton Blue (F9g). */
export const DOSSIER_FEATURE = 'DOSSIER';

/** Fonction « envoi d'e-mails » (F25) : adresse de l'utilisateur et outil `send_email`. */
export const MAIL_FEATURE = 'MAIL';

export enum UserStatus {
	PENDING_ACTIVATION = 'PENDING_ACTIVATION',
	ACTIVE = 'ACTIVE',
	INACTIVE = 'INACTIVE',
	GUEST = 'GUEST',
	JOHN_DOE = 'JOHN_DOE'
}

export enum UserFormFields {
	FIRSTNAME = 'firstName',
	LASTNAME = 'lastName',
	ORGANIZATION = 'organization',
	CONFIDENTIALITY = 'confidentiality',
	GCU = 'gcu',
	AI_AWARENESS = 'aiAwareness',
	AI_TRAINING = 'aiTraining'
}

export enum Role {
	ADMIN = 'ADMIN',
	USER = 'USER',
	EXPERT = 'EXPERT',
	TRANSLATOR = 'TRANSLATOR'
}

export interface IUserAction {
	id: 'validate' | 'reactivate' | 'deactivate' | 'grant' | 'internalize' | 'externalize';
	icon: string;
	tooltip: string;
}
