import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from scripts.build_pages import build_pages
from scripts.patch_data import (EMERALD_RANK, ROLES, FILES, combine_values, digest, patch_span, patch_key,
                                preserve_history, read_snapshot, rebuild, write_snapshot, select_patch_snapshots)
from scripts.update_datasets import collect_patch, update


def snapshot(patch_name='16.17', games=1000, pair_games=100, delta=-4, wr=.4):
    catalog={'source':'Example Stats','rank':'All ranks','region':'Global','queue':'Ranked solo/duo',
             'patch':patch_name,'window':patch_name,'ddragonVersion':patch_name+'.1',
             'asOf':'2026-11-15T10:00:00+00:00','errors':[],
             'champions':[{'id':cid,'key':str(cid),'name':str(cid),'slug':str(cid),
                           'roles':{'jungle':{'games':games if cid==1 else 1000,'wr':.5,'pickRate':50}}} for cid in (1,2)],
             'profileCounts':{role:1 if role=='jungle' else 0 for role in ROLES}}
    profile={'id':1,'role':'jungle','patch':patch_name,'games':games,'wr':wr,
             'enemy':{'top':{'2':[delta,pair_games,wr]}},'ally':{'middle':{'2':[delta/2,pair_games,wr]}},
             'sources':[{'url':'https://example.test/'+patch_name,'sha256':'a'*64}],
             'fetchedAt':catalog['asOf']}
    profiles={role:{'1':profile} if role=='jungle' else {} for role in ROLES}
    return catalog,profiles,{'kind':'patch','patch':patch_name}


class PatchDataTests(unittest.TestCase):
    def test_role_eligibility_uses_half_percent_boundary_and_preserves_primary_roles(self):
        catalog,profiles,manifest=snapshot()
        cases=[(1,4999,False),(3,5000,False),(4,5001,False),(5,1200,True),(6,999,True)]
        cases.append((2,1000000-sum(n for _,n,_ in cases),True))
        template=profiles['jungle']['1'];catalog['champions']=[];profiles['jungle']={}
        for cid,n,primary in cases:
            roles={'jungle':{'games':n,'wr':.5,'pickRate':0}}
            if not primary:roles['middle']={'games':20000,'wr':.5,'pickRate':0}
            catalog['champions'].append({'id':cid,'key':str(cid),'name':str(cid),'slug':str(cid),'roles':roles})
            profiles['jungle'][str(cid)]={**copy.deepcopy(template),'id':cid,'games':n}
        combined,eligible=combine_values([(catalog,profiles,manifest)])
        self.assertEqual(combined['candidateFloorRolePercent'],.5)
        self.assertEqual(set(eligible['jungle']),{'2','3','4','5'})
        self.assertEqual(next(c for c in combined['champions'] if c['id']==3)['roles']['jungle']['pickRate'],.5)
        self.assertIn('jungle',next(c for c in combined['champions'] if c['id']==1)['roles'])

    def test_changed_eligibility_rebuilds_same_patch_inputs_then_reuses_result(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);c,p,_=snapshot();write_snapshot(root/'patches'/'16.17',c,p,kind='patch')
            before={str(path):path.read_bytes() for path in (root/'patches').rglob('*.json')}
            with patch('scripts.patch_data.CANDIDATE_FLOOR_ROLE_PERCENT',.25):
                old=rebuild(root)
            current=rebuild(root)
            self.assertNotEqual(old['datasets'][0]['revision'],current['datasets'][0]['revision'])
            self.assertEqual(read_snapshot(root/'draft')[0]['candidateFloorRolePercent'],.5)
            mtimes={str(path):path.stat().st_mtime_ns for path in root.rglob('*.json')}
            self.assertEqual(rebuild(root),current)
            self.assertEqual(mtimes,{str(path):path.stat().st_mtime_ns for path in root.rglob('*.json')})
            self.assertEqual(before,{str(path):path.read_bytes() for path in (root/'patches').rglob('*.json')})

    def test_pair_weights_use_each_pairs_games_and_keep_patch_normalization(self):
        first=snapshot('16.17',1000,100,-4,.4)
        second=snapshot('16.18',3000,900,2,.6)
        before=copy.deepcopy([first,second]);catalog,profiles=combine_values([second,first])
        self.assertEqual(catalog['source'],first[0]['source'])
        value=profiles['jungle']['1']
        self.assertEqual(value['games'],4000);self.assertAlmostEqual(value['wr'],.55)
        self.assertAlmostEqual(value['enemy']['top']['2'][0],1.4)
        self.assertEqual(value['enemy']['top']['2'][1],1000)
        self.assertAlmostEqual(value['enemy']['top']['2'][2],.58)
        self.assertAlmostEqual(value['ally']['middle']['2'][0],.7)
        self.assertEqual(catalog['patches'],['16.17','16.18'])
        meta=catalog['champions'][0]['roles']['jungle']
        self.assertEqual(meta['games'],4000);self.assertAlmostEqual(meta['pickRate'],100*4000/6000)
        self.assertEqual([first,second],before)
        del second[1]['jungle']['1']['enemy']['top']['2']
        self.assertEqual(combine_values([first,second])[1]['jungle']['1']['enemy']['top']['2'],[-4.0,100,.4])

    def test_overlapping_patches_and_mixed_cohorts_are_rejected(self):
        self.assertEqual(patch_span(['16.17','16.18','16.20']),'16.17–16.18, 16.20')
        with self.assertRaises(ValueError):combine_values([snapshot(),snapshot()])
        wrong=snapshot('16.18');wrong[0]['rank']='Diamond+'
        with self.assertRaises(ValueError):combine_values([snapshot(),wrong])
        wrong=snapshot('16.18');wrong[0]['source']='Other Stats'
        with self.assertRaises(ValueError):combine_values([snapshot(),wrong])
        for value in ('30','../16.17','16.017','16.0'):
            with self.assertRaises(ValueError):patch_key(value)

    def test_original_30_day_files_are_preserved_byte_for_byte_and_never_mixed(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);catalog,profiles,_=snapshot();catalog['window']='30 days'
            write_snapshot(root/'draft',catalog,profiles,kind='historical')
            original={name:(root/'draft'/name).read_bytes() for name in FILES}
            history=preserve_history(root)[0]
            for name in FILES:self.assertEqual((history/name).read_bytes(),original[name])
            c,p,_=snapshot();write_snapshot(root/'patches'/'16.17',c,p,kind='patch')
            manifest=rebuild(root)
            self.assertEqual([entry['kind'] for entry in manifest['datasets']],['combined','historical'])
            self.assertEqual(read_snapshot(root/'draft')[1]['jungle']['1']['games'],1000)
            self.assertEqual(preserve_history(root),[history])
            for name in FILES:self.assertEqual((history/name).read_bytes(),original[name])

    def test_completed_patches_skip_network_and_offline_rebuild_is_idempotent(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);c,p,_=snapshot();c['window']='30 days'
            write_snapshot(root/'draft',c,p,kind='historical');preserve_history(root)
            for number in (17,18):
                c,p,_=snapshot('16.'+str(number));write_snapshot(root/'patches'/c['patch'],c,p,kind='patch')
            first=rebuild(root)
            before={str(path):path.stat().st_mtime_ns for path in root.rglob('*.json')}
            with patch('urllib.request.urlopen',side_effect=AssertionError('Network must not be used')):
                self.assertEqual(update(['16.18','16.17'],root,root/'cache'),first)
            self.assertEqual(before,{str(path):path.stat().st_mtime_ns for path in root.rglob('*.json')})
            (root/'draft'/'jungle.json').write_text('{}')
            self.assertEqual(rebuild(root),first)
            self.assertEqual(read_snapshot(root/'draft')[1]['jungle']['1']['games'],2000)
            c,p,_=snapshot('16.19');write_snapshot(root/'patches'/c['patch'],c,p,kind='patch')
            rebuild(root)
            self.assertEqual(read_snapshot(root/'draft')[0]['patches'],['16.17','16.18','16.19'])
            for path,mtime in before.items():
                if '/patches/' in path.replace('\\','/'):
                    self.assertEqual(Path(path).stat().st_mtime_ns,mtime)

    def test_snapshot_checksums_detect_corruption(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);c,p,_=snapshot();write_snapshot(root,c,p,kind='patch')
            read_snapshot(root,'16.17')
            (root/'jungle.json').write_text('{}')
            with self.assertRaisesRegex(ValueError,'checksum'):read_snapshot(root,'16.17')

    def test_emerald_combines_separately_and_requires_matching_patch_coverage(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for patch_name in ('16.17', '16.18'):
                catalog, profiles, _ = snapshot(patch_name)
                write_snapshot(root/'patches'/patch_name, catalog, profiles, kind='patch')
            emerald_root = root/'emerald-plus'
            catalog, profiles, _ = snapshot('16.17', 2000, 400, 2)
            catalog['rank'] = EMERALD_RANK
            write_snapshot(emerald_root/'patches'/'16.17', catalog, profiles, kind='patch')
            all_ranks = rebuild(root)['datasets'][0]
            self.assertEqual(len(rebuild(root)['datasets']), 1)

            catalog, profiles, _ = snapshot('16.18', 3000, 600, 4)
            catalog['rank'] = EMERALD_RANK
            write_snapshot(emerald_root/'patches'/'16.18', catalog, profiles, kind='patch')
            index = rebuild(root)
            self.assertEqual(index['default'], 'combined')
            self.assertEqual(index['datasets'][0], all_ranks)
            emerald = index['datasets'][1]
            self.assertEqual((emerald['id'], emerald['rank']), ('emerald-plus', EMERALD_RANK))
            self.assertEqual(emerald['patches'], all_ranks['patches'])
            catalog, profiles, _ = read_snapshot(emerald_root/'draft')
            self.assertEqual(catalog['rank'], EMERALD_RANK)
            self.assertEqual(catalog['components'][0]['base'], 'data/emerald-plus/patches/16.17')
            self.assertEqual(profiles['jungle']['1']['games'], 5000)
            self.assertEqual(profiles['jungle']['1']['enemy']['top']['2'], [3.2, 1000, .4])

    def test_pages_publishes_both_combined_datasets_and_only_selected_patch_stats(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary)
            source=root/'dist'
            data=source/'data'
            catalog,profiles,_=snapshot()
            write_snapshot(data/'history'/'30d-test',catalog,profiles,kind='historical')
            write_snapshot(data/'patches'/'16.17',catalog,profiles,kind='patch')
            revised,revised_profiles,_=snapshot(games=2000)
            revised['asOf']='2026-11-16T10:00:00+00:00'
            write_snapshot(data/'patch-revisions'/'16.17'/'capture',revised,revised_profiles,kind='patch')
            catalog['rank'] = EMERALD_RANK
            write_snapshot(data/'emerald-plus'/'patches'/'16.17',catalog,profiles,kind='patch')
            index=rebuild(data)
            (source/'index.html').write_text('<main>Draft Lab</main>',encoding='utf-8')
            (data/'.git').write_text('gitdir: ../../.git/modules/dist/data',encoding='utf-8')
            (data/'collect_draft.py').write_text('# Private collector',encoding='utf-8')
            published=root/'pages'
            build_pages(source,published)
            self.assertEqual((published/'index.html').read_bytes(),(source/'index.html').read_bytes())
            self.assertEqual({path.name for path in (published/'data').iterdir()},{'draft','emerald-plus','patch-inputs','datasets.json'})
            self.assertEqual({path.name for path in (published/'data'/'emerald-plus').iterdir()}, {'draft'})
            for directory in ('draft', 'emerald-plus/draft'):
                self.assertEqual({path.name for path in (published/'data'/directory).iterdir()},set(FILES))
                original_catalog=json.loads((data/directory/'catalog.json').read_bytes())
                published_catalog=json.loads((published/'data'/directory/'catalog.json').read_bytes())
                self.assertNotIn('source',published_catalog)
                self.assertEqual(published_catalog,{k:v for k,v in original_catalog.items() if k!='source'})
                for role in ROLES:
                    original_profiles=json.loads((data/directory/f'{role}.json').read_bytes())['profiles']
                    published_profiles=json.loads((published/'data'/directory/f'{role}.json').read_bytes())['profiles']
                    self.assertEqual(set(published_profiles),set(original_profiles))
                    for cid,profile in published_profiles.items():
                        self.assertNotIn('sources',profile)
                        self.assertEqual(profile,{k:v for k,v in original_profiles[cid].items() if k!='sources'})
            public_index=json.loads((published/'data'/'datasets.json').read_bytes())
            self.assertEqual(len(public_index['datasets']),2)
            for public, original in zip(public_index['datasets'], index['datasets']):
                self.assertEqual({key:value for key,value in public.items() if key not in ('files','patchInputs')},
                                 {key:value for key,value in original.items() if key!='files'})
                for name, checksum in public['files'].items():
                    self.assertEqual(digest((published/public['base']/name).read_bytes()),checksum)
                patch_input, = public['patchInputs']
                self.assertEqual((patch_input['patch'],patch_input['base']),
                                 ('16.17',f'data/patch-inputs/{public["id"]}/16.17'))
                patch_dir=published/patch_input['base']
                self.assertEqual({path.name for path in patch_dir.iterdir()},set(FILES))
                for name, checksum in patch_input['files'].items():
                    self.assertEqual(digest((patch_dir/name).read_bytes()),checksum)
                patch_catalog=json.loads((patch_dir/'catalog.json').read_bytes())
                self.assertEqual(set(patch_catalog),{'patch','rank','asOf','champions'})
                expected=revised_profiles if public['id']=='combined' else profiles
                raw_profile=json.loads((patch_dir/'jungle.json').read_bytes())['profiles']['1']
                self.assertEqual(raw_profile,{key:expected['jungle']['1'][key] for key in ('games','wr','enemy','ally')})
            self.assertEqual(json.loads((data/'datasets.json').read_bytes()),index)

            (data/'emerald-plus'/'draft'/'jungle.json').write_text('{}',encoding='utf-8')
            with self.assertRaisesRegex(ValueError,'checksum'):
                build_pages(source,root/'invalid-pages')
            self.assertFalse((root/'invalid-pages').exists())

    def test_collection_runs_the_private_scraper_with_the_requested_paths(self):
        root=Path(__file__).resolve().parents[2]
        with patch('scripts.update_datasets.subprocess.run') as run:
            collect_patch(Path('cache-patches/16.23'),'16.23',Path('dist/data/patches/16.23'))
        command,options=run.call_args
        args=command[0]
        self.assertEqual(args[:2],[sys.executable,str(root/'dist/data/collect_draft.py')])
        self.assertEqual(args[2:],['--cache',str(Path('cache-patches/16.23')),'--patch','16.23',
                                  '--output',str(Path('dist/data/patches/16.23')),'--all-listed-roles'])
        self.assertTrue(options['check'])

    def test_backfill_collects_emerald_for_saved_patches_and_reuses_existing_captures(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            catalog, profiles, _ = snapshot()
            catalog['window'] = '30 days'
            write_snapshot(root/'history'/'30d-test', catalog, profiles, kind='historical')
            for patch_name in ('16.17', '16.18'):
                catalog, profiles, _ = snapshot(patch_name)
                write_snapshot(root/'patches'/patch_name, catalog, profiles, kind='patch')
            emerald = root/'emerald-plus'/'patches'
            catalog, profiles, _ = snapshot('16.17')
            catalog['rank'] = EMERALD_RANK
            write_snapshot(emerald/'16.17', catalog, profiles, kind='patch')

            def collect(cache, patch_name, output, *, tier):
                self.assertEqual((patch_name, tier), ('16.18', 'emerald_plus'))
                self.assertEqual(cache, root/'cache'/'emerald-plus'/'16.18')
                self.assertEqual(output, emerald/'16.18')
                catalog, profiles, _ = snapshot(patch_name)
                catalog['rank'] = EMERALD_RANK
                write_snapshot(output, catalog, profiles, kind='patch')

            with patch('scripts.update_datasets.collect_patch', side_effect=collect) as download:
                index = update([], root, root/'cache', emerald_plus=True)
                self.assertEqual(update([], root, root/'cache', emerald_plus=True), index)
                self.assertEqual(download.call_count, 1)
            self.assertEqual(index['datasets'][1]['patches'], ['16.17', '16.18'])

    def test_refresh_replaces_overlapping_capture_without_changing_frozen_archives(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary)
            c,p,_=snapshot('16.22',1000,100,-4,.4)
            write_snapshot(root/'patches'/'16.22',c,p,kind='patch')
            original={str(path):path.read_bytes() for path in root.rglob('*.json')}
            c,p,_=snapshot('16.22',3000,900,2,.6)
            c['asOf']='2026-11-17T10:00:00+00:00'
            write_snapshot(root/'patch-revisions'/'16.22'/'fresh',c,p,kind='patch')
            rebuild(root)
            catalog,combined,_=read_snapshot(root/'draft')
            self.assertEqual(catalog['patches'],['16.22'])
            self.assertEqual(catalog['components'][0]['base'],'data/patch-revisions/16.22/fresh')
            self.assertEqual(combined['jungle']['1']['games'],3000)
            self.assertEqual(combined['jungle']['1']['enemy']['top']['2'],[2.0,900,.6])
            for path,raw in original.items():self.assertEqual(Path(path).read_bytes(),raw)
            before={str(path):path.stat().st_mtime_ns for path in root.rglob('*.json')}
            rebuild(root)
            self.assertEqual(before,{str(path):path.stat().st_mtime_ns for path in root.rglob('*.json')})
            (root/'patches'/'16.22'/'jungle.json').write_text('{}')
            with self.assertRaisesRegex(ValueError,'checksum'):select_patch_snapshots(root)

    def test_refresh_latest_uses_fresh_cache_and_preserves_old_patch_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);c,p,_=snapshot();c['window']='30 days'
            write_snapshot(root/'draft',c,p,kind='historical');preserve_history(root)
            for patch_name in ('16.21','16.22'):
                c,p,_=snapshot(patch_name)
                write_snapshot(root/'patches'/patch_name,c,p,kind='patch')
            original={str(path):path.read_bytes() for path in (root/'patches').rglob('*.json')}
            def collect(cache,patch_name,output):
                self.assertEqual(patch_name,'16.22')
                self.assertFalse(cache.exists());self.assertFalse(output.exists())
                c,p,_=snapshot(patch_name,3000);c['asOf']='2026-11-17T10:00:00+00:00'
                write_snapshot(output,c,p,kind='patch')
            with patch('scripts.update_datasets.collect_patch',side_effect=collect) as download:
                update([],root,root/'cache',refresh_latest=True)
                self.assertEqual(download.call_count,1)
            self.assertEqual(original,{str(path):path.read_bytes() for path in (root/'patches').rglob('*.json')})
            self.assertEqual(read_snapshot(root/'draft')[1]['jungle']['1']['games'],4000)

    def test_ambiguous_or_naive_capture_times_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);c,p,_=snapshot('16.22')
            write_snapshot(root/'patches'/'16.22',c,p,kind='patch')
            c,p,_=snapshot('16.22',3000)
            write_snapshot(root/'patch-revisions'/'16.22'/'conflict',c,p,kind='patch')
            with self.assertRaisesRegex(ValueError,'same timestamp'):select_patch_snapshots(root)
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);c,p,_=snapshot();c['asOf']='2026-11-17T10:00:00'
            write_snapshot(root/'patches'/'16.17',c,p,kind='patch')
            with self.assertRaisesRegex(ValueError,'timezone'):select_patch_snapshots(root)

    def test_promoting_a_capture_rebuilds_its_source_path_without_changing_scores(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);c,p,_=snapshot('16.22')
            revision=root/'patch-revisions'/'16.22'/'fresh'
            write_snapshot(revision,c,p,kind='patch')
            first=rebuild(root);before=read_snapshot(root/'draft')[1]
            canonical=root/'patches'/'16.22'
            write_snapshot(canonical,c,p,kind='patch')
            with patch('scripts.patch_data.select_patch_snapshots',
                       side_effect=[[(canonical,read_snapshot(canonical,'16.22'))], []]):
                second=rebuild(root)
            catalog,after,_=read_snapshot(root/'draft')
            self.assertNotEqual(first['datasets'][0]['revision'],second['datasets'][0]['revision'])
            self.assertEqual(catalog['components'][0]['base'],'data/patches/16.22')
            self.assertEqual(before,after)


if __name__=='__main__':unittest.main()
