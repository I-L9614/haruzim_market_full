import { readFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
const out = resolve(process.argv[2]);
await rm(out, {recursive:true,force:true});
await mkdir(join(out,'values'),{recursive:true});
const configPath = process.env.HARUZIM_FIREBASE_CONFIG;
if (configPath) {
  const settings = JSON.parse(await readFile(configPath,'utf8'));
  const project = settings.project_info;
  const client = settings.client.find(c => c.client_info.android_client_info.package_name === 'il.haruzim.manager');
  if (!client) throw new Error('Firebase configuration has no il.haruzim.manager Android app.');
  const fields = { google_app_id: client.client_info.mobilesdk_app_id,
    google_api_key: client.api_key[0]?.current_key, gcm_defaultSenderId: project.project_number, project_id: project.project_id };
  for (const value of Object.values(fields)) if (typeof value !== 'string' || !/^[\w:-]+$/.test(value)) throw new Error('Invalid Firebase Android configuration.');
  const xml = '<resources>'+Object.entries(fields).map(([k,v])=>`<string name="${k}" translatable="false">${v}</string>`).join('')+'</resources>';
  await writeFile(join(out,'values/firebase.xml'),xml);
}
