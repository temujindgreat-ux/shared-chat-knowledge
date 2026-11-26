"""Exercise the private draft API using only new disposable synthetic records."""
import json,uuid
from pathlib import Path
import requests
from verify_contracts_r4_20261124 import login,ROOT,SOURCE

def verify():
    auth=login();other=login();anon=requests.Session();report={'errors':[],'created_test_ids':[],'checks':{}}
    def check(name,ok):
        report['checks'][name]=bool(ok)
        if not ok:report['errors'].append(name)
    def call(action,body,session=auth,origin='https://pajoe.com'):
        return session.post(ROOT+'api/drafts/'+action,json=body,headers={'Origin':origin},timeout=30)
    def private(r):return 'no-store' in r.headers.get('Cache-Control','') and 'noindex' in r.headers.get('X-Robots-Tag','')
    check('anonymous_denied',call('list',{},anon).status_code==403)
    check('cross_origin_denied',call('list',{},origin='https://example.invalid').status_code==403)
    check('get_method_denied',auth.get(ROOT+'api/drafts/list',timeout=30).status_code==405)
    check('unknown_fields_rejected',call('create',{'id':str(uuid.uuid4()),'kind':'template','title':'QA','body':'QA','secret':'notallowed'}).status_code==400)
    check('oversized_body_rejected',call('create',{'id':str(uuid.uuid4()),'kind':'template','title':'QA','body':'a'*3001}).status_code==400)
    uid=str(uuid.uuid4());report['created_test_ids'].append(uid)
    try:
        r=call('create',{'id':uid,'kind':'working','agreement':'supplemental','title':'[QA] Backend draft verification','body':'Disposable synthetic wording. No client data.'});check('create',r.status_code==201);check('private_headers',private(r));item=r.json().get('item',{})
        check('created_version',item.get('version')==1 and item.get('id')==uid)
        r=call('get',{'id':uid},other);check('other_session_reads_backend',r.status_code==200 and r.json().get('item',{}).get('body')=='Disposable synthetic wording. No client data.')
        r=call('update',{'id':uid,'version':1,'title':'[QA] Backend draft verification','body':'Updated synthetic wording.'});check('update',r.status_code==200 and r.json().get('item',{}).get('version')==2)
        r=call('update',{'id':uid,'version':1,'title':'[QA] Stale update','body':'This must not replace current text.'},other);check('stale_edit_conflict',r.status_code==409 and r.json().get('current',{}).get('body')=='Updated synthetic wording.')
        r=call('list',{});check('list_metadata_only',r.status_code==200 and all('body' not in i for i in r.json().get('items',[])))
        r=call('delete',{'id':uid,'version':1});check('stale_delete_conflict',r.status_code==409)
        r=call('get',{'id':uid});check('conflict_retains_body',r.status_code==200 and r.json().get('item',{}).get('body')=='Updated synthetic wording.')
    finally:
        r=call('get',{'id':uid})
        if r.status_code==200:
            deleted=call('delete',{'id':uid,'version':r.json()['item']['version']});check('test_record_cleanup',deleted.status_code==200)
        check('deleted_record_hidden',call('get',{'id':uid}).status_code==404)
        r=call('create',{'id':uid,'kind':'working','agreement':'supplemental','title':'[QA] Late create','body':'No resurrection.'});check('deleted_id_not_recreated',r.status_code==409)
    (SOURCE/'backend-qa-report.json').write_text(json.dumps(report,indent=2));return report
if __name__=='__main__':
    r=verify();print(json.dumps(r,indent=2));raise SystemExit(bool(r['errors']))
