/** Dossier d'un assuré épinglé à une conversation (`/api/conversations/{id}/dossier`). */
export interface Dossier {
	/** NAVS formaté (`756.XXXX.XXXX.XX`). */
	navs: string;
}

/** Personne assurée du dossier (`GET …/dossier/person`) ; `fictitious` : données de développement. */
export interface InsuredPerson {
	navs: string;
	lastName: string;
	firstName: string;
	/** `YYYY-MM-DD`. */
	birthDate: string;
	sex: string;
	nationality: string;
	navsActive: boolean;
	fictitious: boolean;
}

/** Document du dossier (`GET …/dossier/documents`). */
export interface DossierDocument {
	externalId: string;
	/** `YYYY-MM-DD`. */
	date: string | null;
	/** Libellé du type de document. */
	type: string | null;
	typeCode: string;
	description: string;
	comment: string;
	pages: number | null;
	businessItem: string;
}

/** Documents du dossier, du plus récent au plus ancien ; `truncated` : liste limitée aux plus récents. */
export interface DossierDocuments {
	total: number;
	truncated: boolean;
	documents: DossierDocument[];
}
