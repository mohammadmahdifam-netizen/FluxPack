import {DatabaseSync} from 'node:sqlite'
import {readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {randomBytes,createHash} from 'node:crypto'
import {validate} from './bench.mjs'
export const version='1.0.0-dev.4'
export const hash=s=>createHash('sha256').update(s).digest('hex')
export const token=()=>randomBytes(32).toString('base64url')
export const valid=s=>typeof s==='string' && /^[A-Za-z0-9._-]{1,48}$/.test(s)
export function open(dir){
 const db=new DatabaseSync(join(dir,'flux.db'))
 db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON')
 const q=s=>db.prepare(s)
 function tx(fn){
   db.exec('BEGIN IMMEDIATE')
   try{const r=fn();db.exec('COMMIT');return r}
   catch(e){db.exec('ROLLBACK');throw e}
 }
 function log(kind,text,name=null,actor='system',at=Date.now()){
   q('INSERT INTO events VALUES(?,?,?,?,?)').run(at,kind,text,name,actor)
 }
 const schema=q('PRAGMA user_version').get().user_version
 if(schema>1)throw Error('Newer database')
 if(!schema)tx(()=>{
   db.exec(`
   CREATE TABLE agents(name TEXT PRIMARY KEY, digest TEXT UNIQUE, expiry INTEGER, sample TEXT, stale INTEGER DEFAULT 0, country TEXT DEFAULT '', category TEXT DEFAULT '');
   CREATE TABLE events(at INTEGER,kind TEXT,text TEXT,name TEXT,actor TEXT);
   CREATE INDEX chronological ON events(at);
   CREATE TABLE reports(name TEXT REFERENCES agents ON DELETE CASCADE, at INTEGER, payload TEXT);
   CREATE INDEX reports_time ON reports(name,at);
   CREATE TABLE daily(name TEXT REFERENCES agents ON DELETE CASCADE, day INTEGER, bytes INTEGER, PRIMARY KEY(name,day));
   CREATE TABLE health(name TEXT REFERENCES agents ON DELETE CASCADE, at INTEGER, cpu REAL, ram REAL,disk REAL,core INTEGER);
   CREATE INDEX health_time ON health(name,at);
   CREATE TABLE operations(at INTEGER,payload TEXT);
   CREATE TABLE users(login TEXT PRIMARY KEY,role TEXT,digest TEXT);
   CREATE TABLE config(alerts INTEGER,days INTEGER);
   INSERT INTO config VALUES(0,30);
   PRAGMA user_version=1;`)
   function legacy(file,fallback){
    const path=join(dir,file)
    return existsSync(path)?JSON.parse(readFileSync(path,'utf8')):fallback
   }
   const old=legacy('console.json',{})
   for(const [key,name] of legacy('agents.json',[])){
    if(!valid(name)||! /^[a-f0-9]{64}$/.test(key))throw Error('Invalid registry')
    q('INSERT INTO agents(name,digest) VALUES(?,?)').run(name,key)
    const r=old.results?.[key]
    if(r)q('INSERT INTO reports VALUES(?,?,?)').run(name,r.at,JSON.stringify(validate(r.rows)))
   }
   for(const e of old.events||[])log(e.kind,e.text,null,'legacy',e.at)
   if(old.alerts)db.exec('UPDATE config SET alerts=1')
 })
 db.exec(`CREATE TABLE IF NOT EXISTS links(name TEXT PRIMARY KEY REFERENCES agents ON DELETE CASCADE, mode TEXT);
 CREATE TABLE IF NOT EXISTS schedules(name TEXT PRIMARY KEY REFERENCES agents ON DELETE CASCADE, minutes INTEGER, due INTEGER);
 CREATE TABLE IF NOT EXISTS measurements(name TEXT REFERENCES agents ON DELETE CASCADE, at INTEGER, mode TEXT, result TEXT);
 CREATE INDEX IF NOT EXISTS measurements_time ON measurements(name,at);
 CREATE TABLE IF NOT EXISTS traffic(name TEXT REFERENCES agents ON DELETE CASCADE, minute INTEGER, rx INTEGER, tx INTEGER, PRIMARY KEY(name,minute))`)
 function prune(now=Date.now()){
   const cutoff=now-q('SELECT days FROM config').get().days*86400000
   q('DELETE FROM traffic WHERE minute<?').run(Math.floor(cutoff/60000))
   for(const table of ['events','reports','operations','measurements'])q('DELETE FROM '+table+' WHERE at<?').run(cutoff)
   q('DELETE FROM daily WHERE day<?').run(Math.floor(cutoff/86400000))
   q('DELETE FROM health WHERE at<?').run(Math.max(cutoff,now-7*86400000))
 }
 return {db,q,tx,log,prune}
}
