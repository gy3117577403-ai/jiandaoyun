export function unified(db){
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='suite_jobs'").get();
}
export function installOperationsDesk(db){
  db.exec(`CREATE TABLE suite_jobs(
    id TEXT PRIMARY KEY,kind TEXT NOT NULL,source TEXT NOT NULL,line TEXT,owner TEXT NOT NULL REFERENCES members(id),
    step INTEGER NOT NULL,route TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL,rev INTEGER NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL);
    CREATE INDEX suite_source ON suite_jobs(source,status,kind);
    CREATE TABLE suite_events(id INTEGER PRIMARY KEY,job TEXT NOT NULL REFERENCES suite_jobs(id),actor TEXT NOT NULL,
      action TEXT NOT NULL,stage TEXT NOT NULL,note TEXT NOT NULL,stamp TEXT NOT NULL,details TEXT);
    CREATE INDEX suite_job_events ON suite_events(job,id);
    CREATE TABLE suite_requests(actor TEXT NOT NULL,token TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(actor,token));
    CREATE TABLE suite_aux(id TEXT PRIMARY KEY,kind TEXT NOT NULL,number TEXT UNIQUE NOT NULL,owner TEXT NOT NULL,
      body TEXT NOT NULL,phase TEXT NOT NULL,rev INTEGER NOT NULL,stamp TEXT NOT NULL);
    CREATE TABLE suite_finance(id TEXT PRIMARY KEY,source TEXT NOT NULL,kind TEXT NOT NULL,amount TEXT NOT NULL,
      externalNo TEXT NOT NULL,ref TEXT,actor TEXT NOT NULL,stamp TEXT NOT NULL,details TEXT NOT NULL,
      UNIQUE(kind,externalNo));
    CREATE INDEX suite_money ON suite_finance(source,kind);
    CREATE TABLE suite_moves(id INTEGER PRIMARY KEY,job TEXT NOT NULL REFERENCES suite_jobs(id),line TEXT NOT NULL,
      batch TEXT,shipment TEXT,code TEXT,kind TEXT NOT NULL,qty TEXT NOT NULL,stamp TEXT NOT NULL);
    CREATE INDEX suite_move_line ON suite_moves(line,kind);
    CREATE TABLE suite_closed(source TEXT PRIMARY KEY,job TEXT NOT NULL,stamp TEXT NOT NULL);
    CREATE TABLE suite_links(source TEXT PRIMARY KEY,quote TEXT NOT NULL REFERENCES records(id),actor TEXT NOT NULL,stamp TEXT NOT NULL);
    CREATE TABLE suite_plan_delta(job TEXT PRIMARY KEY,doc TEXT NOT NULL,line TEXT NOT NULL,qty TEXT NOT NULL,due TEXT,stamp TEXT NOT NULL);
    CREATE INDEX suite_plan_doc ON suite_plan_delta(doc);
    CREATE TABLE suite_routes(kind TEXT PRIMARY KEY,rev INTEGER NOT NULL,route TEXT NOT NULL,actor TEXT NOT NULL,stamp TEXT NOT NULL);`);
}
