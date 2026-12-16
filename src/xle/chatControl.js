'use strict';
function install(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS xle_chat_control (
    id INTEGER PRIMARY KEY CHECK(id=1),
    paused INTEGER NOT NULL CHECK(paused IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 0)`);
}
function read(db) {
  let row;
  try {row=db.prepare('SELECT paused,revision FROM xle_chat_control WHERE id=1').get();}
  catch(err){if(!err.message.includes('no such table: xle_chat_control'))throw err;}
  return {paused:row?.paused===1,revision:row?.revision || 0};
}
function save(db,paused) {
  if(typeof paused!=='boolean')throw new Error('Invalid chat pause');
  if(read(db).paused!==paused)db.prepare(`INSERT INTO xle_chat_control(id,paused,revision) VALUES(1,?,1)
    ON CONFLICT(id) DO UPDATE SET paused=excluded.paused,revision=xle_chat_control.revision+1`).run(paused?1:0);
  return read(db);
}
function assertActive(db,revision) {
  const state=read(db);
  if(state.paused || (revision!==undefined && state.revision!==revision)) {
    const error=new Error('Character chat paused or pause settings changed');error.chatPaused=true;throw error;
  }
  return state.revision;
}
module.exports={install,read,save,assertActive};
