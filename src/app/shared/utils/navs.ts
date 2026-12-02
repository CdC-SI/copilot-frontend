/** NAVS (13 chiffres commençant par 756, séparateurs `.`, espaces ou `-` tolérés). */
const NAVS = /^756\d{10}$/;

/** Formate un numéro AVS au format `756.XXXX.XXXX.XX` ; toute autre valeur est rendue telle quelle. */
export function formatNavs(value: string): string {
	const digits = value.replace(/[.\s-]/g, '');
	if (!NAVS.test(digits)) return value;
	return `${digits.slice(0, 3)}.${digits.slice(3, 7)}.${digits.slice(7, 11)}.${digits.slice(11)}`;
}
