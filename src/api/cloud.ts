import type { Asset, AssetType } from '../assets/AssetProvider';

export const cloudEnabled = import.meta.env.MODE === 'pages';
export const projectUrl = 'https://ftlegysemqlxvetdxcvf.supabase.co';
const key = 'sb_publishable_HbniH12hc1_tGW3I6HelhQ_GEgNM5Hy';
const sessionKey = 'elevate360.auth';
interface Session { access_token: string; refresh_token: string; expires_at: number; user: { id: string } }
function session(): Session | null { return JSON.parse(sessionStorage.getItem(sessionKey) || 'null'); }
export function signedIn() { return !!session(); }
export function signOut() { sessionStorage.removeItem(sessionKey); }
async function auth(path: string, body: object) {
    const response = await fetch(projectUrl + '/auth/v1/' + path, {
        method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.msg || data.message || data.error_description || 'Authentication failed');
    if (data.access_token) sessionStorage.setItem(sessionKey, JSON.stringify(data));
    return data as Session;
}
export function signIn(email: string, password: string) { return auth('token?grant_type=password', {email, password}); }
let refreshing: Promise<Session> | undefined;
async function activeSession() {
    const s = session();
    if (!s) throw new Error('Sign in to use cloud storage.');
    if (s.expires_at * 1000 > Date.now() + 60000) return s;
    refreshing ??= auth('token?grant_type=refresh_token', {refresh_token: s.refresh_token}).finally(() => refreshing = undefined);
    return refreshing;
}
async function storage(path: string, init: RequestInit = {}) {
    const s = await activeSession();
    const h = new Headers(init.headers);
    h.set('apikey', key); h.set('Authorization', 'Bearer ' + s.access_token);
    const response = await fetch(projectUrl + '/storage/v1/' + path, {...init, headers: h});
    if (!response.ok) throw new Error('Storage request failed (' + response.status + '): ' + await response.text());
    return response;
}
const types: AssetType[] = ['image','video','environment','3dmodel','splat','workspace'];
function mediaUrl(id: string) {return import.meta.env.BASE_URL + 'cloud-media/' + id.split('/').map(encodeURIComponent).join('/');}
function nameOf(id: string) { return id.split('/').pop()!.slice(37); }
export async function listCloud(type: AssetType): Promise<Asset[]> {
    if (!signedIn()) return [];
    const owner = (await activeSession()).user.id;
    const groups = await Promise.all((type === 'all' ? types : [type]).map(async kind => {
        const prefix = owner + '/' + kind;
        const assets: Asset[] = [];
        for (let offset = 0; ; offset += 100) {
            const res = await storage('object/list/elevate360', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefix,limit:100,offset,sortBy:{column:'name',order:'asc'}})});
            const rows = await res.json() as {name:string;id:string}[];
            for (const row of rows.filter(r=>r.id)) {
                const id = prefix + '/' + row.name;
                assets.push({id, name:nameOf(id), type:kind, url:mediaUrl(id), metadata:{_source:'server'}});
            }
            if (rows.length < 100) return assets;
        }
    }));
    return groups.flat();
}
export async function saveCloud(type: string, name: string, file: Blob, existing?: string) {
    const owner = (await activeSession()).user.id;
    const safeName = name.replace(/[^a-zA-Z0-9._-]/g,'_');
    const id = existing || owner + '/' + type + '/' + crypto.randomUUID() + '-' + safeName;
    if (!id.startsWith(owner + '/')) throw new Error('This file belongs to another account.');
    await storage('object/elevate360/' + id, {method:existing?'PUT':'POST',body:file,headers:{'Content-Type':file.type || 'application/octet-stream'}});
    return {id, name, url:mediaUrl(id)};
}
export async function removeCloud(id:string) {
    await storage('object/elevate360', {method:'DELETE', headers:{'Content-Type':'application/json'},body:JSON.stringify({prefixes:[id]})});
}
export function setupCloudReader() {
    navigator.serviceWorker.addEventListener('message', async event => {
        if (event.source !== navigator.serviceWorker.controller || event.data?.type !== 'cloud-read') return;
        try {
            const id = String(event.data.id);
            if (!id.startsWith((await activeSession()).user.id + '/')) throw new Error('Access denied');
            const res = await storage('object/sign/elevate360/' + id.split('/').map(encodeURIComponent).join('/'), {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({expiresIn:120})});
            const {signedURL} = await res.json();
            event.ports[0].postMessage(projectUrl + '/storage/v1' + signedURL);
        } catch {event.ports[0].postMessage(null);}
    });
}
