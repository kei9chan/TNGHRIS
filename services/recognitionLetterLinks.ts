const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const prefix = '/my-recognition/letters/';

// Issued notifications historically pointed to the Awards management page.
// Only a single-record letter link can enter the recipient reader.
export function recognitionLetterDestination(link?: string | null): string | null {
    if (!link) return null;
    const [path, query] = link.split('?');
    let id: string | null = null;
    if (path.startsWith(prefix)) {
        id = path.slice(prefix.length);
    } else if (path.replace(/\/$/, '') === '/evaluation/awards') {
        const params = new URLSearchParams(query);
        const letters = params.getAll('letter');
        if (letters.length === 1 && !params.has('item') && !params.has('requestId')) id = letters[0];
    }
    return id && uuid.test(id) ? prefix + id.toLowerCase() : null;
}
