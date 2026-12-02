import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import {
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {
  chmod,
  cp,
  mkdir,
  open,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify, stripVTControlCharacters } from 'node:util';
import { deflateSync, gzipSync } from 'node:zlib';

import { TemporaryFiles } from '@zukhruf/fs';
import { Launchd } from '@zukhruf/launchd';
import { Pool, WorkerKind, computerStore } from '@zukhruf/pool';
import { Command, type End } from '@zukhruf/process';
import {
  PersistentWriteAheadLog,
  RollbackJournal,
  open as openDatabase,
} from '@zukhruf/sqlite-open';
import { Client, FullDiskAccess } from '@zukhruf/tcc';
import { retryUntilReady, waitFor } from '@zukhruf/testing/async';

import { IndexedDBWriter } from '@eltjs/codec-chromium-indexeddb/test';
import {
  type VisionRead,
  type VisionText,
  visionKind,
} from '@eltjs/source-apple-macos/vision-kind';

import type { ConnectorStatus } from './imports.ts';

// The workspace root: the tests read its fixtures and builds from any
// working directory.
const workspace = resolve(import.meta.dirname, '../../..');

// NoteStore.sqlite's tables as macOS 26.6.2 creates them (schema only, no
// data); the fixture opens it with a write-ahead log, as the real store has.
const noteStoreSchema = `CREATE TABLE ZICCLOUDSYNCINGOBJECT ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZCRYPTOITERATIONCOUNT INTEGER, ZHASMISSINGKEYCHAINITEM INTEGER, ZISPASSWORDPROTECTED INTEGER, ZISRECOVERINGFROMTRASH INTEGER, ZISSHAREDIRTY INTEGER, ZMARKEDFORDELETION INTEGER, ZMINIMUMSUPPORTEDNOTESVERSION INTEGER, ZNEEDSINITIALFETCHFROMCLOUD INTEGER, ZNEEDSTOBEFETCHEDFROMCLOUD INTEGER, ZNEEDSTOFETCHUSERSPECIFICRECORDASSETS INTEGER, ZNEEDSTOSAVEUSERSPECIFICRECORD INTEGER, ZNEEDSTOUPDATEUSERSPECIFICRECORDREFERENCEACTIONS INTEGER, ZCLOUDSTATE INTEGER, ZINVITATION INTEGER, ZLOCKEDNOTESMODE INTEGER, ZSUPPORTSV1NEO INTEGER, ZACCOUNT INTEGER, ZCHECKEDFORLOCATION INTEGER, ZDIDRUNPAPERFORMDETECTION INTEGER, ZFILESIZE INTEGER, ZHANDWRITINGSUMMARYVERSION INTEGER, ZHASMARKUPDATA INTEGER, ZHASPAPERFORM INTEGER, ZIMAGECLASSIFICATIONSUMMARYVERSION INTEGER, ZIMAGEFILTERTYPE INTEGER, ZNEEDSINITIALRELATIONSHIPSETUP INTEGER, ZNEEDSTRANSCRIPTION INTEGER, ZOCRSUMMARYVERSION INTEGER, ZORIENTATION INTEGER, ZSECTION INTEGER, ZURLEXPIRED INTEGER, ZACCOUNT1 INTEGER, ZLOCATION INTEGER, ZMEDIA INTEGER, ZNOTE INTEGER, ZNOTEUSINGTITLEFORNOTETITLE INTEGER, ZPARENTATTACHMENT INTEGER, ZAPPEARANCETYPE INTEGER, ZSCALEWHENDRAWING INTEGER, ZVERSION INTEGER, ZVERSIONOUTOFDATE INTEGER, ZATTACHMENT INTEGER, ZSTATE INTEGER, ZACCOUNT2 INTEGER, ZACCOUNT3 INTEGER, ZMENTIONNOTIFICATIONATTEMPTCOUNT INTEGER, ZMENTIONNOTIFICATIONSTATE INTEGER, ZACCOUNT4 INTEGER, ZNOTE1 INTEGER, ZPARENTATTACHMENT1 INTEGER, ZTYPE INTEGER, ZACCOUNT5 INTEGER, ZACCOUNT6 INTEGER, ZATTACHMENT1 INTEGER, ZATTACHMENTVIEWTYPE INTEGER, ZHASCHECKLIST INTEGER, ZHASCHECKLISTINPROGRESS INTEGER, ZHASEMPHASIS INTEGER, ZHASSYSTEMTEXTATTACHMENTS INTEGER, ZISPINNED INTEGER, ZISSYSTEMPAPER INTEGER, ZLEGACYNOTEWASPLAINTEXT INTEGER, ZNOTEHASCHANGES INTEGER, ZPAPERSTYLETYPE INTEGER, ZPREFERREDBACKGROUNDTYPE INTEGER, ZACCOUNT7 INTEGER, ZFOLDER INTEGER, ZNOTEDATA INTEGER, ZTITLESOURCEATTACHMENT INTEGER, ZDATEHEADERSTYPE INTEGER, ZSORTORDER INTEGER, ZOWNER INTEGER, ZACCOUNTTYPE INTEGER, ZDIDCHOOSETOMIGRATE INTEGER, ZDIDFINISHMIGRATION INTEGER, ZDIDMIGRATEONMAC INTEGER, ZSERVERSIDEUPDATETASKFAILURECOUNT INTEGER, ZSTOREDATASEPARATELY INTEGER, ZACCOUNTDATA INTEGER, ZCUSTOMNOTESORTTYPEVALUE INTEGER, ZFOLDERTYPE INTEGER, ZIMPORTEDFROMLEGACY INTEGER, ZACCOUNT8 INTEGER, ZPARENT INTEGER, ZCREATIONDATE TIMESTAMP, ZCROPPINGQUADBOTTOMLEFTX FLOAT, ZCROPPINGQUADBOTTOMLEFTY FLOAT, ZCROPPINGQUADBOTTOMRIGHTX FLOAT, ZCROPPINGQUADBOTTOMRIGHTY FLOAT, ZCROPPINGQUADTOPLEFTX FLOAT, ZCROPPINGQUADTOPLEFTY FLOAT, ZCROPPINGQUADTOPRIGHTX FLOAT, ZCROPPINGQUADTOPRIGHTY FLOAT, ZDURATION FLOAT, ZMODIFICATIONDATE TIMESTAMP, ZORIGINX FLOAT, ZORIGINY FLOAT, ZPREVIEWUPDATEDATE TIMESTAMP, ZSIZEHEIGHT FLOAT, ZSIZEWIDTH FLOAT, ZHEIGHT FLOAT, ZMODIFIEDDATE TIMESTAMP, ZSCALE FLOAT, ZWIDTH FLOAT, ZSTATEMODIFICATIONDATE TIMESTAMP, ZCREATIONDATE1 TIMESTAMP, ZCREATIONDATE2 TIMESTAMP, ZMODIFICATIONDATEATIMPORT TIMESTAMP, ZCREATIONDATE3 TIMESTAMP, ZFOLDERMODIFICATIONDATE TIMESTAMP, ZLASTACTIVITYRECENTUPDATESVIEWEDDATE TIMESTAMP, ZLASTACTIVITYSUMMARYVIEWEDDATE TIMESTAMP, ZLASTATTRIBUTIONSVIEWEDDATE TIMESTAMP, ZLASTNOTIFIEDDATE TIMESTAMP, ZLASTOPENEDDATE TIMESTAMP, ZLASTVIEWEDMODIFICATIONDATE TIMESTAMP, ZLEGACYMODIFICATIONDATEATIMPORT TIMESTAMP, ZMODIFICATIONDATE1 TIMESTAMP, ZLASTSYNCDATE TIMESTAMP, ZCUSTOMNOTESORTTYPEMODIFICATIONDATE TIMESTAMP, ZDATEFORLASTTITLEMODIFICATION TIMESTAMP, ZPARENTMODIFICATIONDATE TIMESTAMP, ZIDENTIFIER VARCHAR, ZPASSWORDHINT VARCHAR, ZZONEOWNERNAME VARCHAR, ZADDITIONALINDEXABLETEXT VARCHAR, ZFALLBACKIMAGEGENERATION VARCHAR, ZFALLBACKPDFGENERATION VARCHAR, ZFALLBACKSUBTITLEIOS VARCHAR, ZFALLBACKSUBTITLEMAC VARCHAR, ZFALLBACKTITLE VARCHAR, ZHANDWRITINGSUMMARY VARCHAR, ZIMAGECLASSIFICATIONSUMMARY VARCHAR, ZOCRSUMMARY VARCHAR, ZPAPERBUNDLEGENERATION VARCHAR, ZREMOTEFILEURLSTRING VARCHAR, ZSUMMARY VARCHAR, ZTITLE VARCHAR, ZTYPEUTI VARCHAR, ZURLSTRING VARCHAR, ZUSERTITLE VARCHAR, ZGENERATION VARCHAR, ZDEVICEIDENTIFIER VARCHAR, ZDISPLAYTEXT VARCHAR, ZSTANDARDIZEDCONTENT VARCHAR, ZALTTEXT VARCHAR, ZTOKENCONTENTIDENTIFIER VARCHAR, ZTYPEUTI1 VARCHAR, ZCONTENTHASHATIMPORT VARCHAR, ZFILENAME VARCHAR, ZGENERATION1 VARCHAR, ZHOSTAPPLICATIONIDENTIFIER VARCHAR, ZLEGACYCONTENTHASHATIMPORT VARCHAR, ZLEGACYIMPORTDEVICEIDENTIFIER VARCHAR, ZLEGACYMANAGEDOBJECTIDURIREPRESENTATION VARCHAR, ZSELECTEDINKCOLORSTRING VARCHAR, ZSELECTEDINKIDENTIFIER VARCHAR, ZSNIPPET VARCHAR, ZTHUMBNAILATTACHMENTIDENTIFIER VARCHAR, ZTITLE1 VARCHAR, ZWIDGETSNIPPET VARCHAR, ZACCOUNTNAMEFORACCOUNTLISTSORTING VARCHAR, ZNESTEDTITLEFORSORTING VARCHAR, ZNAME VARCHAR, ZSERVERSIDEUPDATETASKLASTATTEMPTEDBUILD VARCHAR, ZSERVERSIDEUPDATETASKLASTATTEMPTEDVERSION VARCHAR, ZSERVERSIDEUPDATETASKLASTCOMPLETEDBUILD VARCHAR, ZSERVERSIDEUPDATETASKLASTCOMPLETEDVERSION VARCHAR, ZUSERRECORDNAME VARCHAR, ZSMARTFOLDERQUERYJSON VARCHAR, ZTITLE2 VARCHAR, ZATTRIBUTEDSNIPPET BLOB, ZATTRIBUTEDTITLE BLOB, ZREPLICAIDTOBUNDLEIDENTIFIER BLOB, ZACTIVITYEVENTSDATA BLOB, ZASSETCRYPTOINITIALIZATIONVECTOR BLOB, ZASSETCRYPTOTAG BLOB, ZCRYPTOINITIALIZATIONVECTOR BLOB, ZCRYPTOSALT BLOB, ZCRYPTOTAG BLOB, ZCRYPTOWRAPPEDKEY BLOB, ZENCRYPTEDVALUESJSON BLOB, ZREPLICAIDTONOTESVERSIONDATA BLOB, ZSERVERRECORDDATA BLOB, ZSERVERSHAREDATA BLOB, ZUNAPPLIEDENCRYPTEDRECORDDATA BLOB, ZUSERSPECIFICSERVERRECORDDATA BLOB, ZCRYPTOPASSPHRASEVERIFIER BLOB, ZMERGEABLEDATA BLOB, ZFALLBACKIMAGECRYPTOINITIALIZATIONVECTOR BLOB, ZFALLBACKIMAGECRYPTOTAG BLOB, ZFALLBACKPDFCRYPTOINITIALIZATIONVECTOR BLOB, ZFALLBACKPDFCRYPTOTAG BLOB, ZLINKPRESENTATIONARCHIVEDMETADATA BLOB, ZMARKUPMODELDATA BLOB, ZMERGEABLEDATA1 BLOB, ZMERGEABLEPREFERREDVIEWSIZE BLOB, ZMETADATADATA BLOB, ZSYNAPSEDATA BLOB, ZTEMPORARYTRANSCRIPTDATA BLOB, ZCRYPTOMETADATAINITIALIZATIONVECTOR BLOB, ZCRYPTOMETADATATAG BLOB, ZENCRYPTEDMETADATA BLOB, ZMETADATA BLOB, ZLASTNOTIFIEDTIMESTAMPDATA BLOB, ZLASTVIEWEDTIMESTAMPDATA BLOB, ZOUTLINESTATEDATA BLOB, ZREPLICAIDTOUSERIDDICTDATA BLOB, ZCRYPTOVERIFIER BLOB, ZSERVERSIDEUPDATETASKCONTINUATIONTOKEN BLOB, ZMERGEABLEDATA2 BLOB );
CREATE TABLE ZICLOCATION ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZPLACEUPDATED INTEGER, ZATTACHMENT INTEGER, ZLATITUDE FLOAT, ZLONGITUDE FLOAT, ZPLACEMARKDATA BLOB );
CREATE TABLE ZICNOTEDATA ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZNOTE INTEGER, ZCRYPTOINITIALIZATIONVECTOR BLOB, ZCRYPTOTAG BLOB, ZDATA BLOB );
CREATE TABLE Z_PRIMARYKEY (Z_ENT INTEGER PRIMARY KEY, Z_NAME VARCHAR, Z_SUPER INTEGER, Z_MAX INTEGER);`;

// Entities as the real store numbers them in Z_PRIMARYKEY.
const noteEntities = {
  ICAccount: 14,
  ICAttachment: 5,
  ICFolder: 15,
  ICInlineAttachment: 9,
  ICMedia: 11,
  ICNote: 12,
} as const;

// A 2×2 table (a1 b1 / a2 b2) as Notes saved it: a gzipped CRDT document.
const noteTable = Buffer.from(
  'H4sIAAAAAAAAE7VVW2jTYBRusq7Lss7F6DaNMjHeRsZKjXhBJzhao9OuStt5HdM0/Z2pWTLTdE4fFCuigogXHCoiMkHBPeh8UJCp+OCD0yGoTIYPvil4x9uDL3rSyzRLQcH5k/TkfOf7z5/v/On5CQf9sIxwUA7mXhnpIp3wiDGr40GCYjjCQc9kp3uzozbPT24wLgKjcS8GtgBsAdhCsARYF9hSxk2Smdzg4UxtvIbAmFkETk9jp/pCETGqIJ+mJNtUv6wjyZA1NYC2GBEtJLduNZhHWAp7gJHdGLmLDNCuD3f64GKodELzzdO2GksjGCA4k7bVOFNBEhD7AaMMeMPPHE5g5k2PB4nUq6/rAq/PNuo3jpV/3OsfXAQoRlPz0eu+/m5h/alU/3Nx4MoyejpJkbjXlOVksoVKI0WAuHLIb6xCG6sohzDuOEngUBwnjY/wcItXYPGc/7sSh1eWxluq/JcuDBh6Z/zW+UwlBrw14eYvQu0VrPOtwQ1qWY0kKCq2aHQDUjKiEiaLtLHceStRaPFcFq/I4hHMTD6TvwSyjbHkLwZk7HD+HA9mecssPPPDpIZ5zaENNB6d/U+1nAAf9PgJ2ApqbXddDy8JVfs98X3XvcsfZ7Pzo5O95+3g0Lt+4XtKPrN4W2nXS4tG2qZxnFWjOEoatwvuz5tahNS1y8/uLMB71Wz2UdJ4/dzd3qlNS8jbGzuOLG85HWcJOYZUQzZ2shWSnq9hsM4EUrawLkkPaTsSbHFTU4O/QY2hTrZY0jPcBFsiIUXJOlylpLV5xPZ2BXl8IX/EEwwHk21RpOcJhA1dVlu5clvAXIWrGAFDR0uCw1Xb8BBqlRMG0huTiiGvEZUkCiAxYXDT/oJpWx2W0RHiJuaFg1rMPiMY9ouGmB9G3OxfsKoZKOFp8PkULRkL71QlUL8qGodK10OxO2AblnbAdvyuMDdFAD3mjDBSMhsTNszkrJ0ZidQnY7IWQpKmx8zy1vyZ4xF0sbXNXHpGPnJEF9WEpMvtRhhlaJUjadnjxh6A+WaAp45i9w9Nqgt8O80Unjt4YaiZp/pmvXfseCKUX2vcPP8ANecrbzszeGpy7Fst39X47HLlmynvT/ac4G0nCE99unk1dWOgfs/xFyW7I3Vje3lbx+WpQGioap7csO9i9FX53M9Pf/C2/rtwMsmQtrekcfjvQCf/CfJmFaHRBwAA',
  'base64',
);

// Protocol Buffers encoding for note bodies: varints and length-delimited
// fields are all a topotext.String needs.
const protobuf = {
  varint(value: number): number[] {
    const bytes: number[] = [];
    let rest = value;
    while (rest > 0x7f) {
      bytes.push((rest & 0x7f) | 0x80);
      rest = Math.floor(rest / 128);
    }
    bytes.push(rest);
    return bytes;
  },
  number(field: number, value: number): number[] {
    return [...protobuf.varint(field << 3), ...protobuf.varint(value)];
  },
  bytes(field: number, value: Uint8Array | string | number[]): number[] {
    const bytes =
      typeof value === 'string' ? [...Buffer.from(value, 'utf8')] : [...value];
    return [
      ...protobuf.varint((field << 3) | 2),
      ...protobuf.varint(bytes.length),
      ...bytes,
    ];
  },
};

type NoteRun = {
  text: string;
  style?: number;
  todo?: { id: string; done: boolean };
  bold?: boolean;
  link?: string;
  attachment?: { id: string; type: string };
};

// A note body as Notes stores it: versioned_document.Document > Version >
// topotext.String { string, attribute runs }, gzipped.
const noteBody = (runs: NoteRun[]) => {
  const text = runs.map((run) => run.text).join('');
  const string = [
    ...protobuf.bytes(2, text),
    ...runs.flatMap((run) =>
      protobuf.bytes(5, [
        ...protobuf.number(1, run.text.length),
        ...(run.style === undefined && run.todo === undefined
          ? []
          : protobuf.bytes(2, [
              ...(run.style === undefined ? [] : protobuf.number(1, run.style)),
              ...(run.todo === undefined
                ? []
                : protobuf.bytes(5, [
                    ...protobuf.bytes(1, Uint8Array.fromHex(run.todo.id)),
                    ...protobuf.number(2, run.todo.done ? 1 : 0),
                  ])),
            ])),
        ...(run.bold ? protobuf.number(5, 1) : []),
        ...(run.link === undefined ? [] : protobuf.bytes(9, run.link)),
        ...(run.attachment === undefined
          ? []
          : protobuf.bytes(12, [
              ...protobuf.bytes(1, run.attachment.id),
              ...protobuf.bytes(2, run.attachment.type),
            ])),
      ]),
    ),
  ];
  return gzipSync(
    Uint8Array.from(
      protobuf.bytes(2, [
        ...protobuf.number(1, 0),
        ...protobuf.bytes(3, string),
      ]),
    ),
  );
};

const richNote = [
  { text: 'Groceries\n', style: 0, bold: true },
  { text: 'Milk\n', style: 103, todo: { id: 'aa'.repeat(16), done: true } },
  { text: 'Eggs\n', style: 103, todo: { id: 'bb'.repeat(16), done: false } },
  { text: 'Buy ' },
  { text: 'fresh', bold: true },
  { text: '\nsee ' },
  { text: 'site', link: 'https://example.com/list' },
  { text: '\n' },
  { text: '￼', attachment: { id: 'ATT-FILE', type: 'public.plain-text' } },
  { text: '\n' },
  {
    text: '￼',
    attachment: { id: 'ATT-TABLE', type: 'com.apple.notes.table' },
  },
  { text: '\ntag ' },
  {
    text: '￼',
    attachment: {
      id: 'INLINE-TAG',
      type: 'com.apple.notes.inlinetextattachment.hashtag',
    },
  },
  { text: '\nlink ' },
  {
    text: '\ufffc',
    attachment: {
      id: 'INLINE-LINK',
      type: 'com.apple.notes.inlinetextattachment.link',
    },
  },
  { text: '\n' },
];

// A store with a formatted note (checklist, link, file, table, tag), a
// locked note, a note in Recently Deleted, a cloud placeholder and a row
// Notes marked for deletion. The file attachment's bytes sit where Notes
// keeps media; the photo's do not, as when iCloud has not downloaded it.
const noteStoreFixture = async (directory: string) => {
  const path = join(directory, 'NoteStore.sqlite');
  const media = join(
    directory,
    'Accounts',
    'ACCOUNT-1',
    'Media',
    'MEDIA-FILE',
    '1_GEN',
  );
  mkdirSync(media, { recursive: true });
  await writeFile(join(media, 'list.txt'), 'attached words');
  using database = openDatabase(path);
  database.exec(noteStoreSchema);
  const entity = database.prepare(
    'INSERT INTO Z_PRIMARYKEY (Z_ENT, Z_NAME) VALUES (?, ?)',
  );
  for (const [name, id] of Object.entries(noteEntities)) entity.run(id, name);
  const created = appleSeconds('2025-01-02T03:04:05.006Z');
  const modified = appleSeconds('2025-02-03T04:05:06.007Z');
  database.exec(`
    INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, Z_ENT, ZIDENTIFIER, ZNAME, ZACCOUNTTYPE) VALUES (1, 14, 'ACCOUNT-1', 'iCloud', 1);
    INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, Z_ENT, ZIDENTIFIER, ZTITLE2, ZACCOUNT8, ZFOLDERTYPE, ZPARENT) VALUES
      (2, 15, 'FOLDER-NOTES', 'Notes', 1, 0, NULL),
      (3, 15, 'FOLDER-TRASH', 'Recently Deleted', 1, 1, NULL),
      (4, 15, 'FOLDER-CHILD', 'Child', 1, 0, 2);
    INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, Z_ENT, ZIDENTIFIER, ZTITLE1, ZFOLDER, ZACCOUNT7, ZNOTEDATA, ZCREATIONDATE3, ZMODIFICATIONDATE1, ZISPINNED, ZISPASSWORDPROTECTED, ZHASCHECKLIST, ZHASCHECKLISTINPROGRESS) VALUES
      (5, 12, 'NOTE-RICH', 'Groceries', 2, 1, 1, ${created}, ${modified}, 1, 0, 1, 1),
      (6, 12, 'NOTE-LOCKED', 'Secret', 2, 1, 2, ${created}, ${modified}, 0, 1, 0, 0),
      (7, 12, 'NOTE-PLACEHOLDER', NULL, NULL, 1, 3, NULL, NULL, 0, 0, 0, 0),
      (8, 12, 'NOTE-TRASHED', 'Old', 3, 1, 4, ${created}, ${modified}, 0, 0, 0, 0);
    INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, Z_ENT, ZIDENTIFIER, ZNOTE, ZACCOUNT1, ZMEDIA, ZTYPEUTI, ZFILESIZE, ZCREATIONDATE, ZMODIFICATIONDATE, ZOCRSUMMARY, ZMARKEDFORDELETION) VALUES
      (9, 5, 'ATT-FILE', 5, 1, 10, 'public.plain-text', 14, ${created}, ${modified}, NULL, 0),
      (11, 5, 'ATT-TABLE', 5, 1, NULL, 'com.apple.notes.table', 0, ${created}, ${modified}, NULL, 0),
      (12, 5, 'ATT-PHOTO', 5, 1, 13, 'public.jpeg', 2048, ${created}, ${modified}, 'photo words', 0),
      (14, 5, 'ATT-LOCKED', 6, 1, NULL, 'public.jpeg', 10, ${created}, ${modified}, 'secret words', 0),
      (16, 5, 'ATT-PURGED', 5, 1, NULL, 'public.jpeg', 10, ${created}, ${modified}, NULL, 1);
    INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, Z_ENT, ZIDENTIFIER, ZFILENAME, ZGENERATION1, ZACCOUNT6, ZATTACHMENT1) VALUES
      (10, 11, 'MEDIA-FILE', 'list.txt', '1_GEN', 1, 9),
      (13, 11, 'MEDIA-PHOTO', 'photo.jpg', '1_GEN', 1, 12);
    INSERT INTO ZICCLOUDSYNCINGOBJECT (Z_PK, Z_ENT, ZIDENTIFIER, ZNOTE1, ZTYPEUTI1, ZALTTEXT, ZTOKENCONTENTIDENTIFIER, ZCREATIONDATE2) VALUES
      (15, 9, 'INLINE-TAG', 5, 'com.apple.notes.inlinetextattachment.hashtag', '#food', 'FOOD', ${created}),
      (17, 9, 'INLINE-LINK', 5, 'com.apple.notes.inlinetextattachment.link', 'Old', 'applenotes:note/note-trashed', ${created});
    INSERT INTO ZICLOCATION (ZATTACHMENT, ZLATITUDE, ZLONGITUDE) VALUES (12, 52.52, 13.405);
  `);
  database
    .prepare(
      'UPDATE ZICCLOUDSYNCINGOBJECT SET ZMERGEABLEDATA1 = ? WHERE Z_PK = 11',
    )
    .run(noteTable);
  const data = database.prepare(
    'INSERT INTO ZICNOTEDATA (Z_PK, ZNOTE, ZDATA) VALUES (?, ?, ?)',
  );
  data.run(1, 5, noteBody(richNote));
  data.run(2, 6, Uint8Array.from([1, 2, 3]));
  data.run(3, 7, noteBody([{ text: 'not downloaded\n' }]));
  data.run(4, 8, noteBody([{ text: 'Old\nthrown away\n' }]));
  return path;
};

const execute = promisify(execFile);

// Safari 27's own schemas on macOS 27, as its stores declare them.
const historySchema = `
CREATE TABLE history_items (id INTEGER PRIMARY KEY AUTOINCREMENT,url TEXT NOT NULL UNIQUE,domain_expansion TEXT NULL,visit_count INTEGER NOT NULL,daily_visit_counts BLOB NOT NULL,weekly_visit_counts BLOB NULL,autocomplete_triggers BLOB NULL,should_recompute_derived_visit_counts INTEGER NOT NULL,visit_count_score INTEGER NOT NULL,status_code INTEGER NOT NULL DEFAULT 0);
CREATE TABLE history_visits (id INTEGER PRIMARY KEY AUTOINCREMENT,history_item INTEGER NOT NULL REFERENCES history_items(id) ON DELETE CASCADE,visit_time REAL NOT NULL,title TEXT NULL,load_successful BOOLEAN NOT NULL DEFAULT 1,http_non_get BOOLEAN NOT NULL DEFAULT 0,synthesized BOOLEAN NOT NULL DEFAULT 0,redirect_source INTEGER NULL UNIQUE REFERENCES history_visits(id) ON DELETE CASCADE,redirect_destination INTEGER NULL UNIQUE REFERENCES history_visits(id) ON DELETE CASCADE,origin INTEGER NOT NULL DEFAULT 0,generation INTEGER NOT NULL DEFAULT 0,attributes INTEGER NOT NULL DEFAULT 0,score INTEGER NOT NULL DEFAULT 0);
CREATE TABLE history_tombstones (id INTEGER PRIMARY KEY AUTOINCREMENT,start_time REAL NOT NULL,end_time REAL NOT NULL,url TEXT,generation INTEGER NOT NULL DEFAULT 0, udid TEXT, attributes INTEGER NOT NULL DEFAULT 0);
CREATE TABLE metadata (key TEXT NOT NULL UNIQUE, value);
CREATE TABLE history_client_versions (client_version INTEGER PRIMARY KEY,last_seen REAL NOT NULL);
CREATE TABLE history_event_listeners (listener_name TEXT PRIMARY KEY NOT NULL UNIQUE,last_seen REAL NOT NULL);
CREATE TABLE history_events (id INTEGER PRIMARY KEY AUTOINCREMENT,event_type TEXT NOT NULL,event_time REAL NOT NULL,pending_listeners TEXT NOT NULL,value BLOB);
CREATE TABLE history_tags (id INTEGER PRIMARY KEY,type INTEGER NOT NULL,level INTEGER NOT NULL,identifier TEXT NOT NULL,title TEXT NOT NULL,modification_timestamp REAL NOT NULL,item_count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE history_items_to_tags (history_item INTEGER NOT NULL,tag_id INTEGER NOT NULL,timestamp REAL NOT NULL,FOREIGN KEY(tag_id) REFERENCES history_tags(id) ON DELETE CASCADE,FOREIGN KEY(history_item) REFERENCES history_items(id) ON DELETE CASCADE,UNIQUE(history_item, tag_id) ON CONFLICT REPLACE);
CREATE TRIGGER increment_count_on_insert AFTER INSERT ON history_items_to_tags BEGIN  UPDATE history_tags SET item_count = item_count + 1 WHERE id = NEW.tag_id;END;
CREATE TRIGGER decrement_count_on_delete BEFORE DELETE ON history_items_to_tags BEGIN  UPDATE history_tags SET item_count = item_count - 1 WHERE id = OLD.tag_id;END;
`;

const tabsSchema = `
CREATE TABLE bookmarks (id INTEGER PRIMARY KEY AUTOINCREMENT,special_id INTEGER DEFAULT 0,parent INTEGER, type INTEGER,title TEXT,url TEXT COLLATE NOCASE,num_children INTEGER DEFAULT 0,editable INTEGER DEFAULT 1,deletable INTEGER DEFAULT 1,hidden INTEGER DEFAULT 0,hidden_ancestor_count INTEGER DEFAULT 0,order_index INTEGER NOT NULL,external_uuid TEXT UNIQUE,read INTEGER DEFAULT NULL,last_modified REAL DEFAULT NULL,server_id TEXT, sync_key TEXT,sync_data BLOB,added INTEGER DEFAULT 1,deleted INTEGER DEFAULT 0,extra_attributes BLOB DEFAULT NULL,local_attributes BLOB DEFAULT NULL,fetched_icon BOOL DEFAULT 0, icon BLOB DEFAULT NULL,dav_generation INTEGER DEFAULT 0,locally_added BOOL DEFAULT 0,archive_status INTEGER DEFAULT 0,syncable BOOL DEFAULT 1,web_filter_status INTEGER DEFAULT 0, modified_attributes UNSIGNED BIG INT DEFAULT 0, date_closed REAL DEFAULT NULL, last_selected_child INTEGER DEFAULT NULL, subtype INTEGER DEFAULT 0, cookies_uuid TEXT DEFAULT NULL, local_storage_uuid TEXT DEFAULT NULL, session_storage_uuid TEXT DEFAULT NULL, topic_title TEXT, feature_text TEXT, fetched_feature_text BOOL DEFAULT 0, is_marked_for_expiration INTEGER, FOREIGN KEY (last_selected_child) REFERENCES bookmarks (id) ON DELETE SET NULL);
CREATE TABLE windows (id INTEGER PRIMARY KEY,active_tab_group_id INTEGER DEFAULT NULL,active_profile_id INTEGER DEFAULT NULL,date_closed REAL DEFAULT NULL,extra_attributes BLOB DEFAULT NULL,is_last_session INTEGER DEFAULT 0,local_tab_group_id INTEGER DEFAULT NULL,private_tab_group_id INTEGER DEFAULT NULL,scene_id TEXT DEFAULT NULL,uuid TEXT NOT NULL UNIQUE,restoration_archive BLOB DEFAULT NULL,FOREIGN KEY (active_tab_group_id) REFERENCES bookmarks (id) ON UPDATE CASCADE ON DELETE SET NULL,FOREIGN KEY (active_profile_id) REFERENCES bookmarks (id) ON UPDATE CASCADE ON DELETE SET NULL,FOREIGN KEY (local_tab_group_id) REFERENCES bookmarks (id) ON UPDATE CASCADE ON DELETE CASCADE,FOREIGN KEY (private_tab_group_id) REFERENCES bookmarks (id) ON UPDATE CASCADE ON DELETE CASCADE);
CREATE TABLE windows_tab_groups (id INTEGER PRIMARY KEY,active_tab_id INTEGER DEFAULT NULL,tab_group_id INTEGER NOT NULL,window_id INTEGER NOT NULL,FOREIGN KEY (active_tab_id) REFERENCES bookmarks (id) ON UPDATE CASCADE ON DELETE CASCADE,FOREIGN KEY (tab_group_id) REFERENCES bookmarks (id) ON UPDATE CASCADE ON DELETE CASCADE,FOREIGN KEY (window_id) REFERENCES windows (id) ON UPDATE CASCADE ON DELETE CASCADE,UNIQUE (tab_group_id, window_id));
CREATE TABLE windows_profiles (id INTEGER PRIMARY KEY,active_tab_group_id INTEGER DEFAULT NULL,profile_id INTEGER NOT NULL,window_id INTEGER NOT NULL,FOREIGN KEY (active_tab_group_id) REFERENCES bookmarks (id) ON UPDATE CASCADE ON DELETE CASCADE,FOREIGN KEY (profile_id) REFERENCES bookmarks (id) ON UPDATE CASCADE ON DELETE CASCADE,FOREIGN KEY (window_id) REFERENCES windows (id) ON UPDATE CASCADE ON DELETE CASCADE,UNIQUE (profile_id, window_id));
CREATE TABLE windows_unnamed_tab_groups (id INTEGER PRIMARY KEY,tab_group_id INTEGER NOT NULL,window_id INTEGER NOT NULL,FOREIGN KEY (tab_group_id) REFERENCES bookmarks (id) ON UPDATE CASCADE ON DELETE CASCADE,FOREIGN KEY (window_id) REFERENCES windows (id) ON UPDATE CASCADE ON DELETE CASCADE,UNIQUE (tab_group_id, window_id));
CREATE TABLE settings (id INTEGER PRIMARY KEY, key TEXT NOT NULL, value NUMERIC NOT NULL, generation INTEGER NOT NULL, device_identifier TEXT NOT NULL, parent INTEGER, sync_data BLOB, modified INTEGER NOT NULL, deleted INTEGER NOT NULL, server_id TEXT,FOREIGN KEY (parent) REFERENCES bookmarks (id) ON UPDATE CASCADE ON DELETE SET NULL, UNIQUE (key, parent));
`;

const cloudTabsSchema = `
CREATE TABLE cloud_tab_devices (device_uuid TEXT PRIMARY KEY NOT NULL,system_fields BLOB NOT NULL,device_name TEXT,device_type_identifier TEXT,has_duplicate_device_name BOOLEAN DEFAULT 0,is_ephemeral_device BOOLEAN DEFAULT 0,last_modified REAL NOT NULL);
CREATE TABLE cloud_tabs (tab_uuid TEXT PRIMARY KEY NOT NULL,system_fields BLOB NOT NULL,device_uuid TEXT NOT NULL,position BLOB NOT NULL,title TEXT,url TEXT NOT NULL,is_showing_reader BOOLEAN DEFAULT 0,is_pinned BOOLEAN DEFAULT 0,reader_scroll_position_page_index INTEGER,scene_id TEXT,last_viewed_time REAL DEFAULT 0,topic_title TEXT,FOREIGN KEY(device_uuid) REFERENCES cloud_tab_devices(device_uuid) ON DELETE CASCADE);
CREATE TABLE cloud_tab_close_requests (close_request_uuid TEXT PRIMARY KEY NOT NULL,system_fields BLOB NOT NULL,destination_device_uuid TEXT NOT NULL,url TEXT NOT NULL,tab_uuid TEXT NOT NULL,FOREIGN KEY(destination_device_uuid) REFERENCES cloud_tab_devices(device_uuid) ON DELETE CASCADE);
CREATE TABLE metadata (key TEXT NOT NULL UNIQUE, value);
`;

const escapeXml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

function xml(value: unknown): string {
  if (typeof value === 'string') return `<string>${escapeXml(value)}</string>`;
  if (typeof value === 'boolean') return value ? '<true/>' : '<false/>';
  if (typeof value === 'bigint') return `<integer>${value}</integer>`;
  if (typeof value === 'number')
    return Number.isInteger(value)
      ? `<integer>${value}</integer>`
      : `<real>${value}</real>`;
  if (value instanceof Date)
    return `<date>${value.toISOString().replace(/\.\d{3}Z$/, 'Z')}</date>`;
  if (value instanceof Uint8Array)
    return `<data>${Buffer.from(value).toString('base64')}</data>`;
  if (Array.isArray(value)) return `<array>${value.map(xml).join('')}</array>`;
  if (value === null || typeof value !== 'object')
    throw new TypeError(`A property list cannot hold ${String(value)}`);
  return `<dict>${Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .map(([key, item]) => `<key>${escapeXml(key)}</key>${xml(item)}`)
    .join('')}</dict>`;
}

// A property list as Safari writes it: binary, converted by plutil.
async function writePlist(path: string, value: unknown): Promise<void> {
  await writeFile(
    path,
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0">${xml(value)}</plist>`,
  );
  await execute('/usr/bin/plutil', ['-convert', 'binary1', path]);
}

async function binaryPlist(
  directory: string,
  value: unknown,
): Promise<Uint8Array> {
  const path = join(directory, `blob-${crypto.randomUUID()}.plist`);
  await writePlist(path, value);
  try {
    return new Uint8Array(await readFile(path));
  } finally {
    await rm(path);
  }
}

// Seconds since 2001-01-01, as Safari's databases and Notes' Core Data
// store times.
const appleSeconds = (iso: string) =>
  (Date.parse(iso) - Date.UTC(2001, 0, 1)) / 1000;

const int32s = (values: readonly number[]) => {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => {
    view.setInt32(index * 4, value, true);
  });
  return bytes;
};

const bookmarksPlist = {
  Title: '',
  WebBookmarkFileVersion: 1,
  WebBookmarkType: 'WebBookmarkTypeList',
  WebBookmarkUUID: 'ROOT',
  Children: [
    {
      Title: 'History',
      WebBookmarkIdentifier: 'History',
      WebBookmarkType: 'WebBookmarkTypeProxy',
      WebBookmarkUUID: 'PROXY-HISTORY',
    },
    {
      Title: 'BookmarksBar',
      WebBookmarkType: 'WebBookmarkTypeList',
      WebBookmarkUUID: 'BAR',
      Children: [
        {
          URIDictionary: { title: 'Example' },
          URLString: 'https://example.com/',
          WebBookmarkType: 'WebBookmarkTypeLeaf',
          WebBookmarkUUID: 'BM-1',
          dateAdded: new Date('2026-01-02T03:04:05Z'),
          featureText: 'An example page.',
        },
        {
          Title: 'Reading',
          WebBookmarkType: 'WebBookmarkTypeList',
          WebBookmarkUUID: 'FOLDER-1',
          Children: [
            {
              URIDictionary: { title: 'Nested' },
              URLString: 'https://example.org/nested',
              WebBookmarkType: 'WebBookmarkTypeLeaf',
              WebBookmarkUUID: 'BM-2',
            },
          ],
        },
      ],
    },
    {
      Title: 'BookmarksMenu',
      WebBookmarkType: 'WebBookmarkTypeList',
      WebBookmarkUUID: 'MENU',
      Children: [],
    },
    {
      Title: 'com.apple.ReadingList',
      ShouldOmitFromUI: true,
      WebBookmarkType: 'WebBookmarkTypeList',
      WebBookmarkUUID: 'READING-LIST',
      Children: [
        {
          ReadingList: {
            DateAdded: new Date('2026-02-01T10:00:00Z'),
            PreviewText: 'A preview',
          },
          ReadingListNonSync: {
            DateLastFetched: new Date('2026-02-01T10:05:00Z'),
            FetchResult: 1,
            Title: 'Fetched title',
            neverFetchMetadata: false,
          },
          URIDictionary: { title: 'Saved' },
          URLString: 'https://example.net/saved',
          WebBookmarkType: 'WebBookmarkTypeLeaf',
          WebBookmarkUUID: 'RL-1',
          imageURL: 'https://example.net/image.png',
        },
      ],
    },
  ],
} as const;

const distantPast = new Date('0001-01-01T00:00:00Z');

const closedTabsPlist = {
  ClosedTabOrWindowPersistentStatesVersion: '1',
  ClosedTabOrWindowPersistentStates: [
    {
      PersistentStateType: 0,
      PersistentState: {
        TabUUID: 'CT-1',
        WindowUUID: 'W-0',
        ProfileUUID: 'DefaultProfile',
        TabTitle: 'Closed alone',
        TabURL: 'https://example.com/closed',
        DateClosed: new Date('2026-03-01T12:00:00Z'),
        LastVisitTime: distantPast,
        TabIndex: 2,
        TabGroupForTab: 'G-1',
        TabGroupTypeForTabKey: true,
        AncestorTabUUIDsKey: ['CT-0'],
        IsMuted: true,
        IsDisposable: false,
        SafeToLoad: true,
        TabStateVersion: 1,
      },
    },
    {
      PersistentStateType: 1,
      PersistentState: {
        WindowUUID: 'W-1',
        ProfileUUID: 'DefaultProfile',
        DateClosed: new Date('2026-03-02T12:00:00Z'),
        IsPrivateWindow: false,
        IsPopupWindow: false,
        Miniaturized: false,
        TabBarHidden: false,
        FavoritesBarHidden: true,
        PrefersReadingListSidebarVisible: false,
        SelectedTabIndex: 1,
        SelectedPinnedTabIndex: 0,
        WindowUnifiedSidebarMode: 0,
        WindowContentRect: '{{0, 0}, {800, 600}}',
        CustomUnifiedFieldText: 'half typed',
        activeTabGroupUUID: 'G-2',
        UnnamedTabGroupUUIDs: ['G-2'],
        TabGroupsToActiveTabs: { 'G-2': 'CT-3' },
        WindowStateVersion: '1',
        TabStates: [
          {
            TabUUID: 'CT-2',
            WindowUUID: 'W-1',
            ProfileUUID: 'DefaultProfile',
            TabTitle: 'First',
            TabURL: 'https://example.com/first',
            DateClosed: new Date('2026-03-02T12:00:00Z'),
            LastVisitTime: new Date('2026-03-02T11:00:00Z'),
            TabIndex: 0,
            TabGroupForTab: 'G-2',
            TabGroupTypeForTabKey: true,
            IsMuted: false,
            IsDisposable: false,
            SafeToLoad: true,
          },
          {
            TabUUID: 'CT-3',
            WindowUUID: 'W-1',
            ProfileUUID: 'DefaultProfile',
            TabTitle: 'Second',
            TabURL: 'https://example.com/second',
            DateClosed: new Date('2026-03-02T12:00:00Z'),
            LastVisitTime: new Date('2026-03-02T11:30:00Z'),
            TabIndex: 1,
            TabGroupForTab: 'G-2',
            TabGroupTypeForTabKey: true,
            IsMuted: false,
            IsDisposable: false,
            SafeToLoad: true,
          },
        ],
      },
    },
    // The same tab closed earlier, listed again after the window.
    {
      PersistentStateType: 0,
      PersistentState: {
        TabUUID: 'CT-1',
        WindowUUID: 'W-0',
        ProfileUUID: 'DefaultProfile',
        TabTitle: 'Closed earlier',
        TabURL: 'https://example.com/closed',
        DateClosed: new Date('2026-02-01T12:00:00Z'),
        TabIndex: 5,
        TabGroupTypeForTabKey: true,
      },
    },
  ],
} as const;

// A Safari library and container holding a little of everything Safari keeps.
async function safariFixture(root: string) {
  const directory = join(root, 'Safari');
  const container = join(root, 'Container');
  await mkdir(directory, { recursive: true });
  await mkdir(container, { recursive: true });
  const triggers = await binaryPlist(root, ['exa', 'examp']);
  {
    using history = openDatabase(join(directory, 'History.db'));
    history.exec(historySchema);
    const item = history.prepare(
      'INSERT INTO history_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    item.run(
      1,
      'https://example.com/',
      null,
      2,
      int32s([20, 0]),
      null,
      null,
      0,
      40,
      0,
    );
    item.run(
      2,
      'https://example.org/',
      'www',
      1,
      int32s([0, 20]),
      int32s([80]),
      triggers,
      1,
      20,
      200,
    );
    const visit = history.prepare(
      'INSERT INTO history_visits VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    visit.run(
      10,
      1,
      appleSeconds('2026-01-10T09:00:00Z'),
      'Example',
      1,
      0,
      0,
      null,
      null,
      0,
      7,
      0,
      100,
    );
    visit.run(
      11,
      1,
      appleSeconds('2026-02-10T09:00:00Z'),
      '',
      1,
      1,
      0,
      null,
      null,
      1,
      8,
      2,
      50,
    );
    visit.run(
      12,
      2,
      appleSeconds('2026-02-10T09:00:01Z'),
      'Org',
      0,
      0,
      0,
      11,
      null,
      1,
      8,
      0,
      0,
    );
    history.exec(
      'UPDATE history_visits SET redirect_destination = 12 WHERE id = 11',
    );
    history
      .prepare('INSERT INTO history_tombstones VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(
        1,
        appleSeconds('2026-01-01T00:00:00Z'),
        appleSeconds('2026-01-02T00:00:00Z'),
        'https://gone.example/',
        5,
        'DEVICE-1',
        0,
      );
    history
      .prepare('INSERT INTO history_tombstones VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(
        2,
        -63_114_076_800,
        appleSeconds('2026-01-03T00:00:00Z'),
        new Uint8Array([0x42, 0x8f, 0x0a]),
        6,
        'DEVICE-1',
        65793,
      );
    history
      .prepare('INSERT INTO history_tombstones VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(
        3,
        appleSeconds('2026-01-04T10:00:00Z'),
        appleSeconds('2026-01-04T11:00:00Z'),
        null,
        7,
        'DEVICE-1',
        65793,
      );
    history
      .prepare('INSERT INTO history_tags VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(1, 1, 200, 'Q2063', 'JSON', appleSeconds('2026-01-11T00:00:00Z'), 0);
    history
      .prepare('INSERT INTO history_items_to_tags VALUES (?, ?, ?)')
      .run(1, 1, appleSeconds('2026-01-11T00:00:00Z'));
  }
  {
    using cloud = openDatabase(join(container, 'CloudTabs.db'));
    cloud.exec(cloudTabsSchema);
    const fields = new Uint8Array([0]);
    cloud
      .prepare('INSERT INTO cloud_tab_devices VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(
        'DEV-1',
        fields,
        'Phone',
        'com.apple.iphone-15-pro-5',
        0,
        0,
        appleSeconds('2026-03-03T00:00:00Z'),
      );
    const position = deflateSync(
      JSON.stringify({
        sortValues: [
          { changeID: 0, sortValue: 1500, deviceIdentifier: 'SORT-DEV' },
        ],
      }),
    );
    cloud
      .prepare(
        'INSERT INTO cloud_tabs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'TAB-1',
        fields,
        'DEV-1',
        position,
        'Remote',
        'https://example.net/',
        0,
        1,
        null,
        'SCENE-1',
        0,
        null,
      );
    cloud
      .prepare('INSERT INTO cloud_tab_close_requests VALUES (?, ?, ?, ?, ?)')
      .run('CR-1', fields, 'DEV-1', 'https://example.net/', 'TAB-1');
  }
  {
    await mkdir(join(container, 'Profiles', 'SERVER-WORK'), {
      recursive: true,
    });
    using work = openDatabase(
      join(container, 'Profiles', 'SERVER-WORK', 'History.db'),
      { journal: new RollbackJournal() },
    );
    work.exec(historySchema);
    work
      .prepare(
        'INSERT INTO history_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        1,
        'https://work.example/',
        null,
        1,
        int32s([20]),
        null,
        null,
        0,
        20,
        0,
      );
    work
      .prepare(
        'INSERT INTO history_visits (id, history_item, visit_time, title) VALUES (?, ?, ?, ?)',
      )
      .run(1, 1, appleSeconds('2026-02-15T08:00:00Z'), 'Work page');
  }
  await tabsFixture(root, join(container, 'SafariTabs.db'));
  const downloaded = join(root, 'Downloads', 'report.pdf');
  await mkdir(join(root, 'Downloads'), { recursive: true });
  await writeFile(downloaded, 'downloaded bytes');
  await writePlist(join(directory, 'Downloads.plist'), {
    DownloadHistory: [
      {
        DownloadEntryIdentifier: 'DL-1',
        DownloadEntryURL: 'https://example.com/report.pdf',
        DownloadEntryPath: downloaded,
        DownloadEntryProfileUUIDStringKey: 'DefaultProfile',
        DownloadEntryDateAddedKey: new Date('2026-03-04T10:00:00Z'),
        DownloadEntryDateFinishedKey: new Date('2026-03-04T10:00:01Z'),
        DownloadEntryProgressBytesSoFar: 16,
        DownloadEntryProgressTotalToLoad: 16,
        DownloadEntryRemoveWhenDoneKey: false,
        DownloadEntryBookmarkBlob: new Uint8Array([1, 2, 3]),
      },
      {
        DownloadEntryIdentifier: 'DL-2',
        DownloadEntryURL: 'https://example.com/archive.zip',
        DownloadEntryPath: join(
          root,
          'Downloads',
          'archive.zip.download',
          'archive.zip',
        ),
        DownloadEntryPostPath: join(
          root,
          'Downloads',
          'archive.zip.download',
          'archive',
          'README',
        ),
        DownloadEntryProfileUUIDStringKey: 'PROFILE-WORK',
        DownloadEntryDateAddedKey: new Date('2026-03-05T10:00:00Z'),
        DownloadEntryDateFinishedKey: new Date('2026-03-05T10:00:01Z'),
        DownloadEntryProgressBytesSoFar: 351,
        DownloadEntryProgressTotalToLoad: 351,
        DownloadEntryRemoveWhenDoneKey: false,
      },
    ],
  });
  await writePlist(join(directory, 'Bookmarks.plist'), bookmarksPlist);
  await writePlist(
    join(directory, 'RecentlyClosedTabs.plist'),
    closedTabsPlist,
  );
  return { directory, container };
}

// An NSKeyedArchiver archive of one object, as Safari archives profile colors.
const archived = (
  className: string,
  fields: Record<string, number | string>,
) => {
  const keys = Object.keys(fields);
  return {
    $archiver: 'NSKeyedArchiver',
    $version: 100000,
    $top: { root: { CF$UID: 1 } },
    $objects: [
      '$null',
      {
        $class: { CF$UID: 2 + keys.length },
        ...Object.fromEntries(
          keys.map((key, index) => [key, { CF$UID: 2 + index }]),
        ),
      },
      ...keys.map((key) => fields[key]),
      { $classname: className, $classes: [className, 'NSObject'] },
    ],
  };
};

// SafariTabs.db with two profiles, a named group with a tab and a group
// Favorite, a window's own groups with an ordinary and a pinned tab, and the
// second profile's device folder, unnamed group and tab.
async function tabsFixture(root: string, path: string) {
  const plist = (value: unknown) => binaryPlist(root, value);
  const session = await plist({
    SessionHistory: {
      SessionHistoryCurrentIndex: 1,
      SessionHistoryVersion: 1,
      SessionHistoryEntries: [
        {
          SessionHistoryEntryURL: 'https://example.com/start',
          SessionHistoryEntryOriginalURL: 'http://example.com/start',
          SessionHistoryEntryTitle: 'Start',
          SessionHistoryEntryWasCreatedByJSWithoutUserInteraction: false,
          SessionHistoryEntryData: new Uint8Array([9]),
        },
        {
          SessionHistoryEntryURL: 'https://example.com/research',
          SessionHistoryEntryOriginalURL: 'https://example.com/research',
          SessionHistoryEntryTitle: 'Research',
          SessionHistoryEntryWasCreatedByJSWithoutUserInteraction: true,
          SessionHistoryEntryShouldOpenExternalURLsPolicyKey: 'allow',
        },
      ],
    },
  });
  const sessionState = new Uint8Array(4 + session.length);
  sessionState.set([0, 0, 0, 2]);
  sessionState.set(session, 4);
  const added = {
    'com.apple.Bookmark': { DateAdded: new Date('2026-03-01T09:00:00Z') },
  };
  const color = await plist(
    archived('WBSNamedColorOption', {
      colorName: 'heatherBlue',
      redComponent: 0.62,
      greenComponent: 0.72,
      blueComponent: 0.74,
      alphaComponent: 1,
    }),
  );
  using tabs = openDatabase(path);
  tabs.exec(tabsSchema);
  const row = tabs.prepare(
    'INSERT INTO bookmarks (id, parent, type, subtype, special_id, hidden, title, url, order_index, external_uuid, server_id, last_modified, last_selected_child, extra_attributes, local_attributes, topic_title) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const bookmark = (
    id: number,
    parent: number | null,
    type: number,
    subtype: number,
    fields: {
      special?: number;
      hidden?: number;
      title?: string;
      url?: string;
      order?: number;
      uuid: string;
      server?: string;
      selected?: number;
      extra?: Uint8Array;
      local?: Uint8Array;
      topic?: string;
    },
  ) =>
    row.run(
      id,
      parent,
      type,
      subtype,
      fields.special ?? 0,
      fields.hidden ?? 0,
      fields.title ?? null,
      fields.url ?? null,
      fields.order ?? 0,
      fields.uuid,
      fields.server ?? null,
      appleSeconds('2026-03-02T00:00:00Z'),
      fields.selected ?? null,
      fields.extra ?? null,
      fields.local ?? null,
      fields.topic ?? null,
    );
  bookmark(0, null, 1, 0, { title: 'Root', uuid: 'Root' });
  bookmark(2, null, 1, 0, { hidden: 1, title: 'pinned', uuid: 'pinned' });
  bookmark(6, 0, 1, 2, {
    uuid: 'DefaultProfile',
    server: 'DefaultProfile',
    extra: await plist({ SymbolImageName: 'person.fill' }),
  });
  bookmark(20, 0, 1, 2, {
    title: 'Work',
    order: 1,
    uuid: 'PROFILE-WORK',
    server: 'SERVER-WORK',
    extra: await plist({
      ...added,
      SymbolImageName: 'briefcase.fill',
      CustomFavoritesFolderServerID: 'FAV-WORK',
      StartPageSectionsData: new TextEncoder().encode(
        JSON.stringify({
          Sections: [
            { Identifier: 'favoritesItemIdentifier', IsEnabled: true },
            { Identifier: 'privacyReportIdentifier', IsEnabled: false },
          ],
        }),
      ),
    }),
  });
  bookmark(21, 20, 1, 3, {
    title: 'Mac',
    uuid: 'DEVICE-FOLDER',
    extra: await plist({
      ...added,
      DeviceTypeIdentifier: 'com.apple.macbookpro',
    }),
  });
  bookmark(22, 21, 1, 0, {
    title: 'Unnamed',
    uuid: 'GROUP-WORK',
    extra: await plist({ ...added, IsUnnamed: true }),
  });
  bookmark(30, 0, 1, 0, {
    title: 'Research',
    order: 2,
    uuid: 'GROUP-NAMED',

    topic: 'Science',
    extra: await plist(added),
  });
  bookmark(31, 30, 1, 1, {
    title: 'TopScopedBookmarkList',
    uuid: 'GROUP-FAVORITES',
  });
  bookmark(32, 30, 0, 0, {
    title: 'Research',
    url: 'https://example.com/research',
    uuid: 'TAB-NAMED',
    extra: await plist({
      ...added,
      LocalTitle: 'Research here',
      DateLastViewed: new Date('2026-03-03T09:00:00Z'),
      DeviceIdentifier: 'DEVICE-1',
    }),
    local: await plist({
      WindowUUID: 'WIN-1',
      TabIndex: 0,
      IsMuted: true,
      LastAccessDate: new Date('0001-01-01T00:00:00Z'),
      LastVisitTime: new Date('2026-03-03T09:00:00Z'),
      AncestorTabUUIDsKey: ['TAB-LOCAL'],
      SessionState: sessionState,
      TabPageContextIDKey: {
        profileIdentifier: 'DefaultProfile',
        keywords: ['physics', 'lab'],
        keywordsWeights: [0.9, 0.25],
        pageLanguage: 'en',
        summary: '',
      },
    }),
  });
  bookmark(33, 31, 0, 0, {
    title: 'Pinned favorite',
    url: 'https://example.com/favorite',
    uuid: 'TAB-FAVORITE',
  });
  tabs.exec('UPDATE bookmarks SET last_selected_child = 32 WHERE id = 30');
  bookmark(40, null, 1, 0, { hidden: 1, title: 'Local', uuid: 'GROUP-LOCAL' });
  bookmark(41, null, 1, 0, {
    hidden: 1,
    title: 'Private',
    uuid: 'GROUP-PRIVATE',
  });
  bookmark(42, 40, 0, 0, {
    title: 'Local tab',
    url: 'https://example.com/local',
    uuid: 'TAB-LOCAL',
    local: await plist({ WindowUUID: 'WIN-1', TabIndex: 1 }),
  });
  bookmark(43, 2, 0, 0, {
    title: 'Mail',
    url: 'https://mail.example/inbox',
    uuid: 'TAB-PINNED',
    extra: await plist({
      IsPinned: true,
      PinnedTitle: 'Mail',
      PinnedAddress: 'https://mail.example/',
    }),
    local: await plist({
      WindowUUID: 'WIN-1',
      TabPageContextIDKey: { profileIdentifier: 'DefaultProfile' },
    }),
  });
  bookmark(50, 22, 0, 0, {
    title: 'Work tab',
    url: 'https://work.example/',
    uuid: 'TAB-WORK',
    local: await plist({
      WindowUUID: 'WIN-2',
      TabPageContextIDKey: { profileIdentifier: 'PROFILE-WORK' },
    }),
  });
  const windowState = await plist({
    WindowUUID: 'WIN-1',
    IsPrivateWindow: false,
    IsPopupWindow: false,
    Miniaturized: false,
    SelectedTabIndex: 0,
    SelectedPinnedTabIndex: 9223372036854775807n,
    TabBarHidden: false,
    FavoritesBarHidden: true,
    PrefersReadingListSidebarVisible: false,
    WindowUnifiedSidebarMode: 0,
    WindowContentRect: '{{0, 0}, {800, 600}}',
    UnnamedTabGroupUUIDs: ['GROUP-LOCAL'],
  });
  const window = tabs.prepare(
    'INSERT INTO windows (id, uuid, active_tab_group_id, active_profile_id, local_tab_group_id, private_tab_group_id, is_last_session, extra_attributes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  window.run(1, 'WIN-1', 30, 6, 40, 41, 1, windowState);
  window.run(2, 'WIN-2', 22, 20, null, null, 1, null);
  tabs
    .prepare(
      'INSERT INTO windows_tab_groups (window_id, tab_group_id, active_tab_id) VALUES (?, ?, ?)',
    )
    .run(1, 30, 32);
  tabs
    .prepare(
      'INSERT INTO windows_unnamed_tab_groups (window_id, tab_group_id) VALUES (?, ?)',
    )
    .run(1, 40);
  tabs
    .prepare(
      'INSERT INTO windows_profiles (window_id, profile_id, active_tab_group_id) VALUES (?, ?, ?)',
    )
    .run(1, 6, 30);
  tabs
    .prepare(
      "INSERT INTO settings (key, value, generation, device_identifier, parent, modified, deleted) VALUES ('ProfileColor', ?, 2, 'DEVICE-1', 20, 0, 0)",
    )
    .run(color);
}

const entry = join(import.meta.dirname, '../dist/main.js');

// Keep the shared store's Unix socket within macOS's 103-byte path limit.
const homes = realpathSync('/tmp');

// The CLI as a script runs it: no terminal, HOME pointing at a Mac whose
// apps' stores the test wrote and whose shared import store the CLI uses.
const cli = (mac: string, ...args: string[]) =>
  new Command(process.execPath, [entry, ...args], {
    cwd: mac,
    env: { ...process.env, HOME: mac },
    clock: globalThis,
  }).run();

// The CLI started alongside the test, as a second process a person or script
// runs while another works; exited settles with how it ended, and end holds
// it once it has ended. printed holds the JSON lines it printed so far, and
// prints waits for one that matches. Disposal stops it.
async function started(mac: string, ...args: string[]) {
  const running = await new Command(process.execPath, [entry, ...args], {
    cwd: mac,
    env: { ...process.env, HOME: mac },
    clock: globalThis,
  }).start();
  // Only whole lines: the one being written has no newline yet.
  const stdout: string[] = [];
  const read = (async () => {
    for await (const line of running.lines()) stdout.push(line);
  })();
  let end: End | undefined;
  void running.ended.then((ended) => {
    end = ended;
  });
  const exited = Promise.all([running.ended, read]).then(([ended]) => ({
    ...ended,
    stdout: stdout.map((line) => `${line}\n`).join(''),
    stderr: running.stderrTail(),
  }));
  const printed = (): Record<string, unknown>[] =>
    stdout.map((line) => JSON.parse(line));
  return {
    process: running,
    exited,
    get end() {
      return end;
    },
    printed,
    async prints(
      matches: (line: Record<string, unknown>) => boolean,
      signal: AbortSignal,
    ) {
      await waitFor(
        () =>
          assert.ok(
            printed().some(matches),
            `never printed it:\n${stdout.join('\n')}\n${running.stderrTail()}`,
          ),
        { signal, interval: 100 },
      );
    },
    [Symbol.asyncDispose]: () => running[Symbol.asyncDispose](),
  };
}

// The user's Notes, where Notes keeps them under HOME. Only Notes has a store
// here; every other connector finds nothing, as on a Mac that denies access.
const withNotes = (mac: string) =>
  noteStoreFixture(join(mac, 'Library/Group Containers/group.com.apple.notes'));

// The CLI in a terminal of its own, typed into as a person would: expect,
// which macOS ships, gives it a 120×40 pseudo-terminal, relays keys and exits
// with the CLI's status. A CLI a signal ended has no status, so expect names
// the signal instead, and exited resolves to it.
function terminal(t: TestContext, mac: string, ...args: string[]) {
  const child = spawn(
    '/usr/bin/expect',
    [
      '-c',
      `set stty_init {columns 120 rows 40}; spawn -noecho {${process.execPath}} {${entry}} ${args.join(' ')}; interact; lassign [wait] pid spawned failed status killed signal; if {$killed eq {CHILDKILLED}} {puts stderr $signal}; exit $status`,
    ],
    { cwd: mac, env: { ...process.env, HOME: mac } },
  );
  let screen = '';
  child.stdout.on('data', (data) => {
    screen += stripVTControlCharacters(String(data));
  });
  let signal = '';
  child.stderr.on('data', (data) => {
    signal += String(data);
  });
  const exited = new Promise<number | string | null>((resolve) =>
    child.once('close', (status) => resolve(signal.trim() || status)),
  );
  return {
    child,
    exited,
    get screen() {
      return screen;
    },
    async shows(text: string) {
      await waitFor(
        () =>
          assert.ok(screen.includes(text), `never showed ${text}:\n${screen}`),
        { signal: t.signal, interval: 100 },
      );
    },
    async type(...keys: string[]) {
      for (const key of keys) {
        child.stdin.write(key);
        await sleep(150);
      }
    },
  };
}

// Polls status until the only selected connector's pass runs.
async function passRunning(mac: string, signal: AbortSignal) {
  await waitFor(
    async () =>
      assert.equal(
        JSON.parse((await cli(mac, 'status', '--json')).stdout)[0]?.state,
        'running',
        'the sync did not start its pass',
      ),
    { signal, interval: 100 },
  );
}

// Writes a pipe once a process opens it to read. A plain write waits for a
// reader in a thread of Node's pool, which no test can stop: a reader that
// never came would hang the whole run instead of failing this test.
async function feed(pipe: string, content: string): Promise<void> {
  // ENXIO: no process has the pipe open to read yet.
  await using handle = await retryUntilReady(
    () => open(pipe, constants.O_WRONLY | constants.O_NONBLOCK),
    {
      minTimeout: 100,
      maxRetryTime: 30_000,
      shouldRetry: ({ error }) => 'code' in error && error.code === 'ENXIO',
    },
  );
  await handle.writeFile(content);
}

const ctrlC = '\x03';
const down = '\x1b[B';
const space = ' ';
const enter = '\r';

const lines = (stdout: string) =>
  stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

test(
  'a connector whose app macOS will not open fails alone, named with the access to grant, while the others load',
  { skip: process.getuid?.() === 0 },
  async () => {
    await using mac = await new TemporaryFiles().directory('cli-e2e-', {
      parent: homes,
    });
    await withNotes(mac.path);
    assert.equal(
      (
        await cli(
          mac.path,
          'setup',
          '--connector',
          'notes',
          '--connector',
          'messages',
        )
      ).exitCode,
      0,
    );
    using _withheld = withheld(join(mac.path, 'Library/Messages'));

    const synced = await cli(mac.path, 'sync');

    assert.equal(synced.exitCode, 1);
    const passes = Object.fromEntries(
      lines(synced.stdout).map((pass) => [pass.connector, pass]),
    );
    assert.equal(passes.notes.status, 'succeeded');
    assert.equal(passes.messages.status, 'failed');
    assert.match(passes.messages.error, /Full Disk Access/);
    const status = JSON.parse((await cli(mac.path, 'status', '--json')).stdout);
    assert.deepEqual(
      status
        .filter(({ enabled }: { enabled: boolean }) => enabled)
        .map(({ connector, state }: { connector: string; state: string }) => [
          connector,
          state,
        ]),
      [
        ['notes', 'succeeded'],
        ['messages', 'failed'],
      ],
    );
  },
);

// The CLI run with a Google client in the environment, as a workspace .env
// once gave it, and with no XDG_CONFIG_HOME, so its configuration folder is
// the one under this Mac's HOME and never the developer's.
function withGoogleEnvironment(mac: string, ...args: string[]) {
  const { XDG_CONFIG_HOME: _, ...env } = process.env;
  return new Command(process.execPath, [entry, ...args], {
    cwd: mac,
    env: {
      ...env,
      HOME: mac,
      GOOGLE_OAUTH_CLIENT_ID: 'environment.apps.googleusercontent.com',
      GOOGLE_OAUTH_CLIENT_SECRET: 'environment-secret',
    },
    clock: globalThis,
  }).run();
}

test('a Calendar import of attachments with no Google client file fails, naming the file to save, even with a client in the environment', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withGoogleEnvironment(mac.path, 'setup', '--connector', 'calendar');

  const synced = await withGoogleEnvironment(mac.path, 'sync');

  assert.equal(synced.exitCode, 1);
  const [pass] = lines(synced.stdout);
  assert.equal(pass.status, 'failed');
  const file = join(mac.path, '.config/context-compiler/client_secret.json');
  assert.ok(
    pass.error.includes(`Google OAuth client in ${file}.`) &&
      pass.error.includes('OAuth client ID of type Desktop app'),
    pass.error,
  );
});

test('a Calendar import of attachments reads the Google client file, and refuses one that holds no Desktop client', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  const file = join(mac.path, '.config/context-compiler/client_secret.json');
  mkdirSync(dirname(file), { recursive: true });
  // What Cloud Console downloads for an OAuth client of type Web application.
  writeFileSync(
    file,
    JSON.stringify({
      web: {
        client_id: 'web.apps.googleusercontent.com',
        client_secret: 'web-secret',
      },
    }),
  );
  await withGoogleEnvironment(mac.path, 'setup', '--connector', 'calendar');

  const synced = await withGoogleEnvironment(mac.path, 'sync');

  assert.equal(synced.exitCode, 1);
  const [pass] = lines(synced.stdout);
  assert.equal(pass.status, 'failed');
  assert.ok(
    pass.error.startsWith(`${file} holds no Desktop OAuth client.`),
    pass.error,
  );
});

test('a second sync of an import another sync is importing says so, waits for that pass and shows it', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  // A pipe the test writes once the second sync waits: the Photos read waits
  // on it, so the first sync's pass still runs when the second starts.
  const pictures = join(mac.path, 'Pictures/photos.json');
  await rm(pictures);
  spawnSync('/usr/bin/mkfifo', [pictures]);
  await cli(mac.path, 'setup', '--connector', 'photos');
  await using first = await started(mac.path, 'sync', '--json');
  await passRunning(mac.path, t.signal);
  const second = terminal(t, mac.path, 'sync');
  try {
    await second.shows('a sync is importing it');

    await writeFile(pictures, JSON.stringify([{ id: 'p1', title: 'Beach' }]));
    const [led, waited] = await Promise.all([first.exited, second.exited]);
    assert.equal(led.exitCode, 0, led.stderr);
    assert.deepEqual(
      lines(led.stdout).map(({ connector, status }) => [connector, status]),
      [['photos', 'succeeded']],
    );
    assert.equal(waited, 0, second.screen);
    assert.match(second.screen, /Photos\s+1 row · 1 stream · \d+s/);
    assert.match(second.screen, /All connectors current\./);
    const attempts = await cli(
      mac.path,
      'query',
      'photos',
      'SELECT count(*) AS n FROM sync_attempts',
      '--json',
    );
    assert.deepEqual(JSON.parse(attempts.stdout), [{ n: 1 }]);
  } finally {
    second.child.kill('SIGKILL');
    await second.exited;
  }
});

test('a sync waiting on another sync whose pass is killed says the pass was interrupted and exits 1', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  // A pipe no one writes to: the first sync's Photos pass runs until killed.
  const pictures = join(mac.path, 'Pictures/photos.json');
  await rm(pictures);
  spawnSync('/usr/bin/mkfifo', [pictures]);
  await cli(mac.path, 'setup', '--connector', 'photos');
  await using first = await started(mac.path, 'sync', '--json');
  await passRunning(mac.path, t.signal);
  const second = terminal(t, mac.path, 'sync');
  try {
    await second.shows('a sync is importing it');

    first.process.signal('SIGKILL');
    const waited = await second.exited;

    assert.equal(waited, 1, second.screen);
    assert.match(
      second.screen,
      /Photos\s+interrupted · the sync importing it stopped/,
    );
    assert.match(second.screen, /Some connectors did not load completely\./);
  } finally {
    second.child.kill('SIGKILL');
    await second.exited;
  }
});

test('a sync of one connector runs while another sync waits on a read of a different one', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  await withConnectors(mac.path);
  // A pipe no one writes to: the Photos pass runs until killed.
  const pictures = join(mac.path, 'Pictures/photos.json');
  await rm(pictures);
  spawnSync('/usr/bin/mkfifo', [pictures]);
  await cli(mac.path, 'setup', '--connector', 'photos', '--connector', 'notes');
  await using photos = await started(
    mac.path,
    'sync',
    '--json',
    '--connector',
    'photos',
  );
  await passRunning(mac.path, t.signal);
  await using notes = await started(
    mac.path,
    'sync',
    '--json',
    '--connector',
    'notes',
  );
  const synced = await notes.exited;
  assert.equal(synced.exitCode, 0, synced.stderr);
  assert.deepEqual(
    lines(synced.stdout).map(({ connector, status }) => [connector, status]),
    [['notes', 'succeeded']],
  );
});

test('Ctrl-C stops a sync at once while a connector waits on a read', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  // A pipe no one writes to: the Photos read waits on it in a thread of
  // Node's pool, which an exit that waits for that pool never gets past.
  const pictures = join(mac.path, 'Pictures/photos.json');
  await rm(pictures);
  spawnSync('/usr/bin/mkfifo', [pictures]);
  await cli(mac.path, 'setup', '--connector', 'photos');
  await using sync = await started(mac.path, 'sync', '--json');
  await passRunning(mac.path, t.signal);

  sync.process.signal('SIGINT');
  const ended = await sync.exited;

  assert.equal(ended.signal, 'SIGINT');
});

test('Ctrl-C typed in a terminal stops a sync at once while a connector waits on a read', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  // A pipe no one writes to, as above: the Photos read never returns.
  const pictures = join(mac.path, 'Pictures/photos.json');
  await rm(pictures);
  spawnSync('/usr/bin/mkfifo', [pictures]);
  await cli(mac.path, 'setup', '--connector', 'photos');
  const sync = terminal(t, mac.path, 'sync');
  try {
    await passRunning(mac.path, t.signal);
    await sync.shows('Photos photos');

    await sync.type(ctrlC);
    const ended = await sync.exited;

    assert.equal(ended, 'SIGINT', sync.screen);
  } finally {
    sync.child.kill('SIGKILL');
    await sync.exited;
  }
  assert.match(sync.screen, /Sync interrupted/);
});

test('SIGTERM stops a sync in a terminal at once while its spinner shows', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  const pictures = join(mac.path, 'Pictures/photos.json');
  await rm(pictures);
  spawnSync('/usr/bin/mkfifo', [pictures]);
  await cli(mac.path, 'setup', '--connector', 'photos');
  const sync = terminal(t, mac.path, 'sync');
  try {
    await passRunning(mac.path, t.signal);
    await sync.shows('Photos photos');
    // expect runs the CLI as its only child.
    const pid = spawnSync('/usr/bin/pgrep', ['-P', String(sync.child.pid)], {
      encoding: 'utf8',
    }).stdout.trim();
    assert.match(pid, /^\d+$/, 'expect runs no CLI');

    process.kill(Number(pid), 'SIGTERM');
    const ended = await sync.exited;

    assert.equal(ended, 'SIGTERM', sync.screen);
  } finally {
    sync.child.kill('SIGKILL');
    await sync.exited;
  }
  assert.match(sync.screen, /Sync interrupted/);
});

// The OCR workers below a process, at any depth: the terminal runs the CLI
// under expect.
async function ocrWorkers(root: number): Promise<number[]> {
  const { stdout } = await execute('/bin/ps', ['-axo', 'pid=,ppid=,comm=']);
  const rows = stdout
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/));
  const below = new Set([root]);
  for (let grew = true; grew;) {
    grew = false;
    for (const [pid, ppid] of rows)
      if (below.has(Number(ppid)) && !below.has(Number(pid))) {
        below.add(Number(pid));
        grew = true;
      }
  }
  return rows.flatMap(([pid, , comm]) =>
    below.has(Number(pid)) && comm!.endsWith('/vision-worker')
      ? [Number(pid)]
      : [],
  );
}

test('only a command that reads files starts the OCR workers', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  // A pipe no one writes to: the Photos pass runs until the sync stops.
  const pictures = join(mac.path, 'Pictures/photos.json');
  await rm(pictures);
  spawnSync('/usr/bin/mkfifo', [pictures]);

  // A setup waiting at its first question has read no file.
  const wizard = terminal(t, mac.path, 'setup');
  try {
    await wizard.shows('Which connectors should be imported?');
    assert.deepEqual(await ocrWorkers(wizard.child.pid!), []);
  } finally {
    wizard.child.kill();
    await wizard.exited;
  }

  await cli(mac.path, 'setup', '--connector', 'photos');
  await using sync = await started(mac.path, 'sync', '--json');
  await passRunning(mac.path, t.signal);
  assert.notDeepEqual(await ocrWorkers(sync.process.pid), []);
});

test('a setup that removes a connector stops the sync importing it, while the rest loads, and the next sync removes its import', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  await withConnectors(mac.path);
  // A pipe the test writes only after the removal: the Photos read waits on
  // it, so its pass is running when another setup removes Photos.
  const pictures = join(mac.path, 'Pictures/photos.json');
  await rm(pictures);
  spawnSync('/usr/bin/mkfifo', [pictures]);
  await cli(mac.path, 'setup', '--connector', 'notes', '--connector', 'photos');
  await using sync = await started(mac.path, 'sync', '--json');
  const imported: string = await waitFor(
    async () => {
      const photos = JSON.parse(
        (await cli(mac.path, 'status', '--json')).stdout,
      ).find(({ connector }: { connector: string }) => connector === 'photos');
      assert.equal(photos?.state, 'running', 'the Photos pass did not start');
      return photos.database;
    },
    { signal: t.signal, interval: 100 },
  );

  const removed = await cli(mac.path, 'setup', '--connector', 'notes');
  // Longer than the sync takes to hear of the removal; then the Photos read
  // gets its next message.
  await sleep(3_000);
  await writeFile(pictures, JSON.stringify([{ id: 'p1', title: 'Beach' }]));
  const synced = await sync.exited;

  assert.equal(removed.exitCode, 0, removed.stderr);
  assert.equal(synced.exitCode, 0, synced.stderr);
  assert.deepEqual(
    lines(synced.stdout).map(({ connector, status }) => [connector, status]),
    [
      ['notes', 'succeeded'],
      ['photos', 'removed'],
    ],
  );
  assert.equal(existsSync(dirname(String(imported))), true);
  assert.equal((await cli(mac.path, 'sync')).exitCode, 0);
  assert.equal(existsSync(dirname(String(imported))), false);
});

test("a sync leaves the key locks of the store's single flight in place and campaigns for none of them", async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  const store = join(
    mac.path,
    'Library/Application Support/Context Compiler/Imports',
  );
  const locks = join(store, 'execution-locks');
  // Each key lock with its inode: a lock removed and opened again is a new
  // file that a second leader of the same key could hold.
  const held = () =>
    readdirSync(locks).map((name) => [name, statSync(join(locks, name)).ino]);
  await cli(mac.path, 'setup', '--connector', 'notes');
  const first = await cli(mac.path, 'sync');
  assert.equal(first.exitCode, 0, first.stderr);
  const before = held();

  const synced = await cli(mac.path, 'sync');

  assert.equal(synced.exitCode, 0, synced.stderr);
  assert.notDeepEqual(before, []);
  assert.deepEqual(held(), before);
  assert.deepEqual(
    readdirSync(store).filter((name) => name.startsWith('execution-locks.')),
    [],
  );
});

test("status prints the connectors while a write holds the store's settings, instead of printing nothing", async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  await cli(mac.path, 'setup', '--connector', 'notes');
  // Stands in for a setup or a sync writing the store's settings.
  const writer = openDatabase(
    join(
      mac.path,
      'Library/Application Support/Context Compiler/Imports/settings.sqlite',
    ),
    { journal: new PersistentWriteAheadLog() },
  );
  writer.exec('BEGIN EXCLUSIVE');

  let reported: Awaited<ReturnType<typeof cli>>;
  try {
    // The settings are in write-ahead-log mode, so status reads what the
    // last commit holds while the write is open.
    reported = await cli(mac.path, 'status', '--json');
  } finally {
    writer.exec('ROLLBACK');
    writer.close();
  }

  assert.equal(reported.exitCode, 0, reported.stderr);
  assert.deepEqual(
    JSON.parse(reported.stdout)
      .filter(({ enabled }: { enabled: boolean }) => enabled)
      .map(({ connector, state }: { connector: string; state: string }) => [
        connector,
        state,
      ]),
    [['notes', 'never']],
  );
});

test('setup, sync, status and query read the Notes this Mac holds through documented views', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);

  const setup = await cli(mac.path, 'setup', '--connector', 'notes', '--json');
  const synced = await cli(mac.path, 'sync');
  const status = await cli(mac.path, 'status', '--json');
  const views = await cli(mac.path, 'query', 'notes', '--tables', '--json');
  const titles = await cli(
    mac.path,
    'query',
    'notes',
    'SELECT title FROM notes WHERE title IS NOT NULL ORDER BY title',
    '--json',
  );

  assert.equal(setup.exitCode, 0, setup.stderr);
  assert.deepEqual(JSON.parse(setup.stdout), {
    connectors: [{ connector: 'notes', scope: {}, includeAttachments: true }],
  });
  assert.equal(synced.exitCode, 0, synced.stderr);
  assert.equal(lines(synced.stdout)[0].status, 'succeeded');
  const [notes] = JSON.parse(status.stdout);
  assert.equal(notes.state, 'succeeded');
  assert.notEqual(notes.lastSuccessAt, null);
  assert.match(
    notes.database,
    new RegExp(
      `^${join(realpathSync(mac.path), 'Library/Application Support/Context Compiler/Imports/notes')}/[0-9a-f]{16}/data\\.sqlite$`,
    ),
  );
  // Agents find the same import through the store's settings file.
  const selected = spawnSync(
    '/usr/bin/sqlite3',
    [
      '-readonly',
      '-json',
      join(
        mac.path,
        'Library/Application Support/Context Compiler/Imports/settings.sqlite',
      ),
      'SELECT connector, database FROM selected_connectors',
    ],
    { encoding: 'utf8' },
  );
  assert.deepEqual(
    JSON.parse(selected.stdout).map(
      ({ connector, database }: { connector: string; database: string }) => [
        connector,
        realpathSync(
          join(
            mac.path,
            'Library/Application Support/Context Compiler/Imports',
            database,
          ),
        ),
      ],
    ),
    [['notes', notes.database]],
  );
  const readable = JSON.parse(views.stdout);
  assert.ok(
    readable.some(
      ({ view, rows }: { view: string; rows: number }) =>
        view === 'notes' && rows > 0,
    ),
    views.stdout,
  );
  assert.ok(
    readable.some(
      ({ view }: { view: string }) => view === 'inline_attachments',
    ),
  );
  assert.deepEqual(
    JSON.parse(titles.stdout).map(({ title }: { title: string }) => title),
    ['Groceries', 'Old', 'Secret'],
  );
});

test('a sync ends with the text of the attachments it stored, which a query finds by that text', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  const setup = await cli(mac.path, 'setup', '--connector', 'notes', '--json');
  assert.equal(setup.exitCode, 0, setup.stderr);

  const synced = await cli(mac.path, 'sync');

  assert.equal(synced.exitCode, 0, synced.stderr);
  const found = await cli(
    mac.path,
    'query',
    'notes',
    `SELECT t.status, t.content FROM attachments a
     JOIN attachment_text t ON t.ref = a.attachmentRef
     WHERE t.content LIKE '%attached words%'`,
    '--json',
  );
  assert.equal(found.exitCode, 0, found.stderr);
  assert.deepEqual(JSON.parse(found.stdout), [
    { status: 'computed', content: 'attached words' },
  ]);
});

test('changing what a connector imports, down to its attachments, loads the new selection completely on the next sync', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  await cli(mac.path, 'setup', '--connector', 'notes');
  await cli(mac.path, 'sync');
  const options = JSON.parse(
    (await cli(mac.path, 'options', 'notes', '--json')).stdout,
  );
  const trash = options
    .flatMap(
      ({ options }: { options: { id: string; label: string }[] }) => options,
    )
    .find(
      ({ label }: { label: string }) => label === 'iCloud / Recently Deleted',
    );

  // Narrowing flags bind to the --connector before them, here the second one.
  const rescoped = await cli(
    mac.path,
    'setup',
    '--connector',
    'messages',
    '--connector',
    'notes',
    '--collection',
    trash.id,
    '--no-attachments',
  );
  const synced = await cli(mac.path, 'sync');
  const titles = await cli(
    mac.path,
    'query',
    'notes',
    'SELECT title FROM notes',
    '--json',
  );

  assert.equal(rescoped.exitCode, 0, rescoped.stderr);
  const notesPass = lines(synced.stdout).find(
    ({ connector }) => connector === 'notes',
  );
  assert.equal(notesPass.status, 'succeeded', synced.stdout);
  assert.deepEqual(
    JSON.parse(titles.stdout).map(({ title }: { title: string }) => title),
    ['Old'],
  );
  const fileColumns = await cli(
    mac.path,
    'query',
    'notes',
    "SELECT name FROM catalog WHERE name LIKE '%.attachmentRef'",
    '--json',
  );
  assert.deepEqual(JSON.parse(fileColumns.stdout), []);
});

test('a command a script cannot run fails and says why, changing nothing', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  await cli(mac.path, 'setup', '--connector', 'notes');
  await cli(mac.path, 'sync');

  const unnamed = await cli(mac.path, 'setup');
  const misplaced = await cli(
    mac.path,
    'setup',
    '--collection',
    'FOLDER-NOTES',
    '--connector',
    'notes',
  );
  const undated = await cli(
    mac.path,
    'setup',
    '--connector',
    'contacts',
    '--since',
    '2025-01-01',
  );
  const twoStatements = await cli(
    mac.path,
    'query',
    'notes',
    'SELECT 1; DELETE FROM notes',
  );
  // Indented further than the second statement is long, the way an editor
  // or an agent might send it.
  const unselected = await cli(mac.path, 'sync', '--connector', 'calendar');
  const indented = await cli(
    mac.path,
    'query',
    'notes',
    `${' '.repeat(12)}SELECT 1; SELECT 2`,
  );

  for (const run of [
    unnamed,
    misplaced,
    undated,
    unselected,
    twoStatements,
    indented,
  ])
    assert.equal(run.exitCode, 1, run.stderr);
  assert.match(unselected.stderr, /calendar is not set up/);
  assert.match(unnamed.stderr, /--connector/);
  assert.match(misplaced.stderr, /must follow the --connector/);
  assert.match(undated.stderr, /date filtering is unavailable/);
  assert.match(twoStatements.stderr, /one SQL statement/);
  const status = JSON.parse((await cli(mac.path, 'status', '--json')).stdout);
  assert.deepEqual(
    status
      .filter(({ enabled }: { enabled: boolean }) => enabled)
      .map(({ connector }: { connector: string }) => connector),
    ['notes'],
  );
});

test('a query of a connector that is set up but never synced says to sync it', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  await cli(mac.path, 'setup', '--connector', 'notes');

  const query = await cli(mac.path, 'query', 'notes', 'SELECT 1');

  assert.equal(query.exitCode, 1, query.stderr);
  assert.match(query.stderr, /Notes has not synced yet; run: sync/);
});

test('the setup wizard saves what the person picks and syncs it when asked', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  const wizard = terminal(t, mac.path, 'setup');
  try {
    await wizard.shows('Which connectors should be imported?');
    // Connectors are listed by name; Notes is the fifteenth.
    await wizard.type(...Array.from({ length: 14 }, () => down), space, enter);
    await wizard.shows('Narrow any connector?');
    await wizard.type(space, enter);
    await wizard.shows('Notes: accounts');
    await wizard.type(enter);
    await wizard.shows('iCloud / Recently Deleted');
    await wizard.type(down, space, enter);
    await wizard.shows('date last edited since');
    await wizard.type(enter);
    await wizard.shows('date last edited until');
    await wizard.type(enter);
    await wizard.shows('Sync now?');
    await wizard.type(enter);

    assert.equal(await wizard.exited, 0, wizard.screen);
  } finally {
    wizard.child.kill();
  }

  assert.match(wizard.screen, /Notes\s+\d+ rows/);
  const [notes] = JSON.parse((await cli(mac.path, 'status', '--json')).stdout);
  assert.equal(notes.state, 'succeeded');
  const titles = await cli(
    mac.path,
    'query',
    'notes',
    'SELECT title FROM notes',
    '--json',
  );
  assert.deepEqual(
    JSON.parse(titles.stdout).map(({ title }: { title: string }) => title),
    ['Old'],
  );
});

// The user's own connectors, where both hosts look for them under HOME:
// the Photos connector an agent wrote, as its TypeScript source, and Drafts,
// which does not parse.
async function withConnectors(mac: string) {
  const connectors = join(
    mac,
    'Library/Application Support/Context Compiler/Connectors',
  );
  await mkdir(join(connectors, 'photos'), { recursive: true });
  await writeFile(
    join(connectors, 'photos/package.json'),
    JSON.stringify({
      type: 'module',
      exports: './photos-connector.ts',
      contextCompiler: { name: 'photos', title: 'Photos' },
    }),
  );
  await writeFile(
    join(connectors, 'photos/photos-connector.ts'),
    await readFile(
      resolve(
        workspace,
        'packages/connectors/manifest/src/fixtures/photos/photos-connector.ts',
      ),
    ),
  );
  await mkdir(join(connectors, 'drafts'), { recursive: true });
  await writeFile(
    join(connectors, 'drafts/package.json'),
    JSON.stringify({
      type: 'module',
      exports: './drafts-connector.ts',
      contextCompiler: { name: 'drafts', title: 'Drafts' },
    }),
  );
  await writeFile(
    join(connectors, 'drafts/drafts-connector.ts'),
    'export default {',
  );
  await mkdir(join(mac, 'Pictures'));
  await writeFile(
    join(mac, 'Pictures/photos.json'),
    JSON.stringify([
      { id: 'p1', title: 'Beach' },
      { id: 'p2', title: 'Snow' },
    ]),
  );
}

test('a connector the user added syncs and answers queries beside the built-in connectors, through its presets too, and one that does not load is reported while the rest work', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  const presets = join(
    mac.path,
    'Library/Application Support/Context Compiler/Connectors/photos/presets',
  );
  await mkdir(presets);
  await writeFile(
    join(presets, 'titled_photos.sql'),
    [
      '-- titled_photos: Each photo with its title in capitals.',
      '-- id: The photo identifier.',
      '-- title: The title in capitals.',
      'CREATE TEMP VIEW titled_photos AS SELECT id, upper(title) AS title FROM photos;',
    ].join('\n'),
  );

  const setup = await cli(mac.path, 'setup', '--connector', 'photos');
  const sync = await cli(mac.path, 'sync');
  const photos = await cli(
    mac.path,
    'query',
    'photos',
    'SELECT id, title FROM photos ORDER BY id',
    '--json',
  );
  const titled = await cli(
    mac.path,
    'query',
    'photos',
    'SELECT id, title FROM titled_photos ORDER BY id',
    '--json',
  );
  const tables = await cli(mac.path, 'query', 'photos', '--tables', '--json');

  assert.equal(setup.exitCode, 0, setup.stderr);
  assert.match(setup.stderr, /^Drafts could not be loaded: /m);
  assert.equal(sync.exitCode, 0, sync.stderr);
  assert.equal(photos.exitCode, 0, photos.stderr);
  assert.deepEqual(JSON.parse(photos.stdout), [
    { id: 'p1', title: 'Beach' },
    { id: 'p2', title: 'Snow' },
  ]);
  assert.equal(titled.exitCode, 0, titled.stderr);
  assert.deepEqual(JSON.parse(titled.stdout), [
    { id: 'p1', title: 'BEACH' },
    { id: 'p2', title: 'SNOW' },
  ]);
  assert.equal(tables.exitCode, 0, tables.stderr);
  assert.deepEqual(JSON.parse(tables.stdout).at(-1), {
    view: 'titled_photos',
    rows: null,
    coverage: 'Preset, loaded before each query',
  });
});

test('a sync after a connector keyed its stream anew clears that stream, says why, and loads it again with only what the app holds now', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  await cli(mac.path, 'setup', '--connector', 'photos');
  await cli(mac.path, 'sync');
  // A new release of the connector keys its photos by title and id, and the
  // app no longer holds Snow.
  const connector = join(
    mac.path,
    'Library/Application Support/Context Compiler/Connectors/photos/photos-connector.ts',
  );
  const keyed = await readFile(connector, 'utf8');
  const rekeyed = keyed.replace(
    "primaryKey: ['id'],",
    "primaryKey: ['title', 'id'],",
  );
  assert.notEqual(rekeyed, keyed);
  await writeFile(connector, rekeyed);
  await writeFile(
    join(mac.path, 'Pictures/photos.json'),
    JSON.stringify([{ id: 'p1', title: 'Beach' }]),
  );

  const sync = await cli(mac.path, 'sync');
  const photos = await cli(
    mac.path,
    'query',
    'photos',
    'SELECT id, title FROM photos ORDER BY id',
    '--json',
  );

  assert.equal(sync.exitCode, 0, sync.stderr);
  assert.deepEqual(
    sync.stdout
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .filter(({ status }) => status === 'cleared')
      .map(({ connector, stream, error }) => ({
        connector,
        stream,
        why: /changed its primaryKey/.test(error),
      })),
    [{ connector: 'photos', stream: 'photos', why: true }],
  );
  assert.equal(photos.exitCode, 0, photos.stderr);
  assert.deepEqual(JSON.parse(photos.stdout), [{ id: 'p1', title: 'Beach' }]);
});

test('a selected connector that was removed is reported by status, and sync still loads the other connectors', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  await withConnectors(mac.path);
  await cli(mac.path, 'setup', '--connector', 'notes', '--connector', 'photos');
  await rm(
    join(
      mac.path,
      'Library/Application Support/Context Compiler/Connectors/photos',
    ),
    { recursive: true },
  );

  const sync = await cli(mac.path, 'sync');
  const status = await cli(mac.path, 'status', '--json');

  assert.equal(sync.exitCode, 1, sync.stderr);
  assert.equal(status.exitCode, 0, status.stderr);
  const [notes, photos] = JSON.parse(status.stdout);
  assert.equal(notes.enabled, true);
  assert.equal(notes.state, 'succeeded');
  assert.equal(photos.enabled, true);
  assert.equal(photos.state, 'failed');
  assert.match(photos.error, /^No connector named photos is loaded/);
});

test('--until takes in the day it names, and a day that is not on the calendar is refused', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);

  const impossible = await cli(
    mac.path,
    'setup',
    '--connector',
    'notes',
    '--until',
    '2025-02-30',
  );
  const setup = await cli(
    mac.path,
    'setup',
    '--connector',
    'notes',
    '--until',
    '2025-02-03',
  );
  await cli(mac.path, 'sync');
  const notes = await cli(
    mac.path,
    'query',
    'notes',
    "SELECT title FROM notes WHERE title = 'Groceries'",
    '--json',
  );

  assert.equal(impossible.exitCode, 1, impossible.stderr);
  assert.match(impossible.stderr, /Use YYYY-MM-DD/);
  assert.equal(setup.exitCode, 0, setup.stderr);
  const [status] = JSON.parse((await cli(mac.path, 'status', '--json')).stdout);
  assert.equal(status.selection, 'until 2025-02-03');
  // Groceries was last edited at 2025-02-03T04:05Z.
  assert.deepEqual(JSON.parse(notes.stdout), [{ title: 'Groceries' }]);
});

test('--since and --until name days on the clock of the Mac the CLI runs on, and status shows them as typed', async () => {
  // Groceries was last edited at 2025-02-03T04:05Z: the evening of 2 February
  // in Honolulu, ten hours behind UTC.
  const inHonolulu = (mac: string, ...args: string[]) =>
    new Command(process.execPath, [entry, ...args], {
      cwd: mac,
      env: { ...process.env, HOME: mac, TZ: 'Pacific/Honolulu' },
      clock: globalThis,
    }).run();
  const imported = async (...bounds: string[]) => {
    await using mac = await new TemporaryFiles().directory('cli-e2e-', {
      parent: homes,
    });
    await withNotes(mac.path);
    await inHonolulu(mac.path, 'setup', '--connector', 'notes', ...bounds);
    await inHonolulu(mac.path, 'sync');
    const [status] = JSON.parse(
      (await inHonolulu(mac.path, 'status', '--json')).stdout,
    );
    return {
      selection: status.selection,
      notes: JSON.parse(
        (
          await inHonolulu(
            mac.path,
            'query',
            'notes',
            "SELECT title FROM notes WHERE title = 'Groceries'",
            '--json',
          )
        ).stdout,
      ),
    };
  };

  const until = await imported('--until', '2025-02-02');
  const since = await imported('--since', '2025-02-03');

  assert.deepEqual(until, {
    selection: 'until 2025-02-02',
    notes: [{ title: 'Groceries' }],
  });
  assert.deepEqual(since, { selection: 'from 2025-02-03', notes: [] });
});

test('one SQL statement runs however it is spaced or commented', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  await cli(mac.path, 'setup', '--connector', 'notes');
  await cli(mac.path, 'sync');

  const commented = await cli(
    mac.path,
    'query',
    'notes',
    '\n  -- how many notes\n  SELECT count(*) AS n FROM notes; -- all of them\n',
    '--json',
  );

  assert.equal(commented.exitCode, 0, commented.stderr);
  assert.equal(JSON.parse(commented.stdout)[0].n, 3);
});

// The user's Safari: history under ~/Library/Safari and tabs where Safari
// keeps its sandbox container. Returns History.db, which Safari commits each
// visit to.
async function withSafari(mac: string): Promise<string> {
  const library = join(mac, 'Library');
  const { directory, container } = await safariFixture(library);
  const sandboxed = join(
    library,
    'Containers/com.apple.Safari/Data/Library/Safari',
  );
  mkdirSync(dirname(sandboxed), { recursive: true });
  renameSync(container, sandboxed);
  return join(directory, 'History.db');
}

// Visits to the fixture's first page, at each time given, committed together
// as Safari commits what it has.
function visit(history: string, ...at: string[]): void {
  using database = openDatabase(history);
  const insert = database.prepare(
    'INSERT INTO history_visits (history_item, visit_time) VALUES (1, ?)',
  );
  database.exec('BEGIN');
  for (const time of at) insert.run(appleSeconds(time));
  database.exec('COMMIT');
}

test('sync loads Safari history from its library and tabs from where Safari keeps its sandbox container', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  visit(await withSafari(mac.path), '2026-04-01T00:00:00Z');
  await cli(mac.path, 'setup', '--connector', 'safari');

  const synced = await cli(mac.path, 'sync');

  assert.equal(synced.exitCode, 0, synced.stderr);
  const visits = await cli(
    mac.path,
    'query',
    'safari',
    "SELECT count(*) AS n FROM history_visits WHERE visitedAt LIKE '2026-04-01%'",
    '--json',
  );
  assert.equal(JSON.parse(visits.stdout)[0].n, 1, visits.stderr);
  const tabs = await cli(
    mac.path,
    'query',
    'safari',
    'SELECT count(*) AS n FROM tabs',
    '--json',
  );
  assert.ok(JSON.parse(tabs.stdout)[0].n > 0, tabs.stderr);
});

// How many passes an import's sync history holds.
const attempts = async (mac: string, connector: string): Promise<number> =>
  JSON.parse(
    (
      await cli(
        mac,
        'query',
        connector,
        'SELECT count(*) AS n FROM sync_attempts',
        '--json',
      )
    ).stdout,
  )[0].n;

test('a sync of a connector a sync watch keeps current says so and exits 0, running no pass of its own', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withSafari(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  await watch.prints(({ connector }) => connector === 'safari', t.signal);
  const before = await attempts(mac.path, 'safari');

  await using sync = await started(mac.path, 'sync', '--json');
  const synced = await sync.exited;
  const shown = terminal(t, mac.path, 'sync');
  try {
    const exited = await shown.exited;
    assert.equal(synced.exitCode, 0, synced.stderr);
    assert.deepEqual(lines(synced.stdout), [
      { connector: 'safari', status: 'watched' },
    ]);
    assert.equal(exited, 0, shown.screen);
    assert.match(
      shown.screen,
      /Safari\s+kept current by context-compiler sync watch/,
    );
    assert.equal(await attempts(mac.path, 'safari'), before);
  } finally {
    shown.child.kill('SIGKILL');
    await shown.exited;
  }
});

test('a setup that removes a watched connector keeps its import while the watch owns it, then the watch stops watching it within seconds, removes its import and keeps running', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withSafari(mac.path);
  await withConnectors(mac.path);
  // A pipe the test writes only after the removal: the Photos read waits on
  // it, so the watch is in its pass, and owns the import, when the setup
  // runs. Without it the watch could hear of the removal and let the import
  // go first, as it did under load (#2641).
  const pictures = join(mac.path, 'Pictures/photos.json');
  await rm(pictures);
  spawnSync('/usr/bin/mkfifo', [pictures]);
  await cli(mac.path, 'setup', '--connector', 'photos');
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  const imported: string = await waitFor(
    async () => {
      const photos = JSON.parse(
        (await cli(mac.path, 'status', '--json')).stdout,
      ).find(({ connector }: { connector: string }) => connector === 'photos');
      assert.equal(photos?.state, 'running', 'the Photos pass did not start');
      return dirname(photos.database);
    },
    { signal: t.signal, interval: 100 },
  );

  const removed = await cli(mac.path, 'setup', '--connector', 'safari');
  const kept = existsSync(imported);
  // Longer than the watch takes to hear of the removal, a second; then the
  // Photos read gets its next message and the pass ends.
  await sleep(3_000);
  await writeFile(pictures, JSON.stringify([{ id: 'p1', title: 'Beach' }]));
  await watch.prints(
    ({ connector, status }) => connector === 'photos' && status === 'removed',
    t.signal,
  );

  assert.equal(removed.exitCode, 0, removed.stderr);
  assert.equal(kept, true, 'the setup removed an import a watch owned');
  assert.equal(watch.end?.exitCode, undefined, 'the watch exited');
  assert.equal(existsSync(imported), false);
});

test('a sync watch started with no connector set up keeps running, and loads a connector set up under it', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withSafari(mac.path);
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  await watch.prints(({ status }) => status === 'unselected', t.signal);
  // Longer than the watch takes to read the selection a few times.
  await sleep(3_000);
  const idle = watch.end?.exitCode;

  await cli(mac.path, 'setup', '--connector', 'safari');

  assert.equal(idle, undefined, 'the watch exited with nothing set up');
  await watch.prints(
    ({ connector, status }) => connector === 'safari' && status === 'succeeded',
    t.signal,
  );
});

test('a sync watch reports a connector another setup removed, keeps running, and watches it again once it is set up again', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withSafari(mac.path);
  await withNotes(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  await watch.prints(
    ({ connector, status }) => connector === 'safari' && status === 'succeeded',
    t.signal,
  );

  await cli(mac.path, 'setup', '--connector', 'notes');
  await watch.prints(
    ({ connector, status }) => connector === 'safari' && status === 'removed',
    t.signal,
  );
  // Longer than the watch takes to read the selection a few times, so a
  // watch that started Safari again from the old selection shows its pass.
  await sleep(3_000);
  const meanwhile = watch.printed();
  const running = watch.end?.exitCode;
  await cli(mac.path, 'setup', '--connector', 'safari');

  assert.equal(running, undefined, 'the watch exited once Safari was removed');
  assert.deepEqual(
    meanwhile
      .slice(
        meanwhile.findIndex(
          ({ connector, status }) =>
            connector === 'safari' && status === 'removed',
        ) + 1,
      )
      .filter(({ connector }) => connector === 'safari'),
    [],
  );
  await watch.prints(() => {
    const shown = watch.printed();
    const removal = shown.findIndex(
      ({ connector, status }) => connector === 'safari' && status === 'removed',
    );
    return shown
      .slice(removal + 1)
      .some(
        ({ connector, status }) =>
          connector === 'safari' && status === 'succeeded',
      );
  }, t.signal);
});

test('a second sync watch of a connector another one keeps current waits without a pass, and takes over once that one is stopped', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withSafari(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  await using first = await started(mac.path, 'sync', 'watch', '--json');
  await first.prints(({ connector }) => connector === 'safari', t.signal);
  await using second = await started(mac.path, 'sync', 'watch', '--json');
  await second.prints(({ status }) => status === 'waiting', t.signal);
  const waited = await attempts(mac.path, 'safari');

  first.process.signal('SIGINT');
  const stopped = await first.exited;
  await second.prints(({ status }) => status === 'succeeded', t.signal);

  assert.equal(waited, 1);
  assert.equal(stopped.signal, 'SIGINT');
  assert.deepEqual(
    second.printed().map(({ connector, status }) => [connector, status]),
    [
      ['safari', 'waiting'],
      ['safari', 'succeeded'],
    ],
  );
  assert.equal(await attempts(mac.path, 'safari'), 2);
});

test('a connector whose change signals break the contract stops alone and says so, while the others keep loading what changes', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  const history = await withSafari(mac.path);
  await withConnectors(mac.path);
  // Photos as a connector whose change signal tells about no stream.
  const photos = join(
    mac.path,
    'Library/Application Support/Context Compiler/Connectors/photos/photos-connector.ts',
  );
  const signal = 'streams, interval: 1000';
  const source = await readFile(photos, 'utf8');
  assert.ok(source.includes(signal), 'the Photos fixture watches another way');
  await writeFile(
    photos,
    source.replace(signal, 'streams: [], interval: 1000'),
  );
  await cli(
    mac.path,
    'setup',
    '--connector',
    'safari',
    '--connector',
    'photos',
  );
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  await watch.prints(
    ({ connector, status }) => connector === 'photos' && status === 'stopped',
    t.signal,
  );
  await watch.prints(({ connector }) => connector === 'safari', t.signal);

  visit(history, '2026-04-02T00:00:00Z');
  await watch.prints(
    ({ connector, streams }) =>
      connector === 'safari' &&
      Array.isArray(streams) &&
      streams.some(
        ({ stream, written }) => stream === 'historyVisits' && written === 1,
      ),
    t.signal,
  );

  const photosLines = watch
    .printed()
    .filter(({ connector }) => connector === 'photos');
  assert.deepEqual(
    photosLines.map(({ status }) => status),
    ['failed', 'stopped'],
  );
  assert.match(
    String(photosLines[0]?.error),
    /No change signal tells about stream photos/,
  );
  assert.equal(watch.end?.exitCode, undefined, 'the watch stopped altogether');
});

test('a connector whose change signal fails for a system reason is reported failed with its error and read again at the next check, while the others keep loading what changes', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  const history = await withSafari(mac.path);
  await withConnectors(mac.path);
  // Photos as a connector whose change signal fails once its library is gone.
  const photos = join(
    mac.path,
    'Library/Application Support/Context Compiler/Connectors/photos/photos-connector.ts',
  );
  const imports = "import { readFile } from 'node:fs/promises';";
  const sourceClass = 'class PhotosSource extends Source {';
  const signal =
    'gauge: new Unchanging(), streams, interval: 1000, timeout: 1000';
  const fixture = await readFile(photos, 'utf8');
  assert.ok(
    [imports, sourceClass, signal].every((text) => fixture.includes(text)),
    'the Photos fixture watches another way',
  );
  await writeFile(
    photos,
    fixture
      .replace(imports, "import { readFile, stat } from 'node:fs/promises';")
      .replace(
        sourceClass,
        `class Library extends Gauge<number> {
  readonly #path: string;

  constructor(path: string) {
    super();
    this.#path = path;
  }

  protected async read(): Promise<number> {
    const { mtimeMs } = await stat(this.#path).catch(() => {
      throw new Error('The photo library went away');
    });
    return mtimeMs;
  }
}

${sourceClass}`,
      )
      .replace(
        signal,
        "gauge: new Library(join(this.#home, 'Pictures/photos.json')), streams, interval: 100, timeout: 1000",
      ),
  );
  await cli(
    mac.path,
    'setup',
    '--connector',
    'safari',
    '--connector',
    'photos',
  );
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  const photosLines = () =>
    watch.printed().filter(({ connector }) => connector === 'photos');
  const statuses = () => photosLines().map(({ status }) => status);
  await watch.prints(
    ({ connector, status }) => connector === 'photos' && status === 'succeeded',
    t.signal,
  );
  await watch.prints(({ connector }) => connector === 'safari', t.signal);

  const library = join(mac.path, 'Pictures/photos.json');
  const listed = await readFile(library);
  await rm(library);
  await watch.prints(() => statuses().includes('failed'), t.signal);
  // The library is back before the watcher watches again.
  await writeFile(library, listed);
  visit(history, '2026-04-03T00:00:00Z');
  await watch.prints(
    ({ connector, streams }) =>
      connector === 'safari' &&
      Array.isArray(streams) &&
      streams.some(
        ({ stream, written }) => stream === 'historyVisits' && written === 1,
      ),
    t.signal,
  );
  await watch.prints(
    () => statuses().slice(statuses().indexOf('failed')).includes('succeeded'),
    t.signal,
  );

  assert.deepEqual(statuses(), ['succeeded', 'failed', 'succeeded']);
  assert.match(String(photosLines()[1]?.error), /The photo library went away/);
  assert.equal(watch.end?.exitCode, undefined, 'the watch stopped altogether');
});

test('sync watch --connector watches only the connectors it names', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withSafari(mac.path);
  await withConnectors(mac.path);
  await cli(
    mac.path,
    'setup',
    '--connector',
    'safari',
    '--connector',
    'photos',
  );

  await using watch = await started(
    mac.path,
    'sync',
    'watch',
    '--json',
    '--connector',
    'photos',
  );
  await watch.prints(({ connector }) => connector === 'photos', t.signal);
  // A watch passes every connector it watches at once, side by side, so a
  // watched Safari would pass within moments of Photos.
  await sleep(2_000);
  watch.process.signal('SIGTERM');
  const ended = await watch.exited;
  assert.deepEqual(
    lines(ended.stdout).map(({ connector, status }) => [connector, status]),
    [['photos', 'succeeded']],
  );
});

test('status says a watched connector is current as of the watch’s latest check while its store changes nothing', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  // passd has never fetched these passes from iCloud, so Wallet's store is
  // current whenever it is read, and only the watch's checks move it.
  withWallet(mac.path);
  await cli(mac.path, 'setup', '--connector', 'wallet');
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  await watch.prints(({ connector }) => connector === 'wallet', t.signal);
  const status = async () =>
    JSON.parse((await cli(mac.path, 'status', '--json')).stdout)[0];
  const passed = await status();

  // A pass is current as of when it began, before it completed: only a
  // later check can make the connector current past its last success.
  const shown = await waitFor(
    async () => {
      const current = await status();
      assert.ok(
        current.currentAsOf > passed.lastSuccessAt,
        `never checked: ${JSON.stringify(current)}`,
      );
      return current;
    },
    { signal: t.signal, interval: 200 },
  );

  assert.equal(shown.lastSuccessAt, passed.lastSuccessAt);
  assert.ok(
    shown.streams.every(
      ({ currentAsOf }: { currentAsOf: string }) =>
        currentAsOf > passed.lastSuccessAt,
    ),
    JSON.stringify(shown.streams),
  );
});

test('sync watch loads each change Safari commits until SIGTERM stops it, keeping every pass it finished', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  const history = await withSafari(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  await watch.prints(({ connector }) => connector === 'safari', t.signal);
  const visited = (count: number) =>
    watch.prints(
      ({ streams }) =>
        Array.isArray(streams) &&
        streams.some(
          ({ stream, written }) =>
            stream === 'historyVisits' && written === count,
        ),
      t.signal,
    );

  visit(history, '2026-04-01T00:00:00Z');
  await visited(1);
  visit(history, '2026-04-02T00:00:00Z', '2026-04-02T01:00:00Z');
  await visited(2);
  watch.process.signal('SIGTERM');
  const ended = await watch.exited;

  assert.equal(ended.signal, 'SIGTERM');
  assert.ok(
    watch.printed().every(({ status }) => status === 'succeeded'),
    JSON.stringify(watch.printed()),
  );
  const visits = await cli(
    mac.path,
    'query',
    'safari',
    "SELECT count(*) AS n FROM history_visits WHERE visitedAt >= '2026-04-01'",
    '--json',
  );
  assert.equal(JSON.parse(visits.stdout)[0].n, 3, visits.stderr);
});

test('a copy that fails is shown as the pass its sync history recorded, not as an error of the sync', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  await writeFile(
    join(mac.path, 'Pictures/photos.json'),
    JSON.stringify([{ id: 'p1', title: 'Beach' }, 'not a photo']),
  );
  await cli(mac.path, 'setup', '--connector', 'photos');

  const synced = await cli(mac.path, 'sync');

  assert.equal(synced.exitCode, 1);
  const [pass] = lines(synced.stdout);
  assert.equal(pass.connector, 'photos');
  // The photo before the entry that is not one loaded.
  assert.equal(pass.status, 'partial');
  assert.match(pass.error, /Each entry in photos\.json is a photo/);
  assert.doesNotMatch(synced.stderr, /^error:/m);
});

test("status shows a connector partial, naming the stream and its error, while that stream's latest attempt failed behind later passes that did not read it, until its next attempt succeeds", async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  // A connector with a stream per file, each read again only once its own
  // file changes, as a change signal per stream reads it (elt ADR 0020).
  const connector = join(
    mac.path,
    'Library/Application Support/Context Compiler/Connectors/library',
  );
  await mkdir(connector, { recursive: true });
  await writeFile(
    join(connector, 'package.json'),
    JSON.stringify({
      type: 'module',
      exports: './library-connector.ts',
      contextCompiler: { name: 'library', title: 'Library' },
    }),
  );
  await writeFile(
    join(connector, 'library-connector.ts'),
    `import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { Catalog, type ChangeSignal, Gauge, Source, Stream } from '@eltjs/elt';
import type { Choice } from '@workspace/connector/choice';
import { Connector } from '@workspace/connector/connector';

const stream = (name: string) =>
  new Stream({
    name,
    jsonSchema: {
      type: 'object',
      description: 'One entry of ' + name + '.json.',
      properties: { id: { type: 'string', description: 'The entry identifier.' } },
    },
    primaryKey: ['id'],
    sourceDefinedCursor: true,
    supportedSyncModes: ['full_refresh', 'incremental'],
  });

class Written extends Gauge<number> {
  readonly #path: string;

  constructor(path: string) {
    super();
    this.#path = path;
  }

  protected async read(): Promise<number> {
    return (await stat(this.#path)).mtimeMs;
  }
}

class LibrarySource extends Source {
  readonly identity = 'library';
  readonly #home: string;
  protected readonly catalog = new Catalog([stream('albums'), stream('photos')]);

  constructor(home: string) {
    super();
    this.#home = home;
  }

  coverage() {
    return { description: 'every entry in albums.json and photos.json', selection: {} };
  }

  async currentAsOf() {
    return null;
  }

  protected async open() {
    return new AsyncDisposableStack();
  }

  #file(name: string): string {
    return join(this.#home, 'Pictures', name + '.json');
  }

  changeSignals(streams: readonly Stream[]): ChangeSignal[] {
    return streams.map((one) => ({
      gauge: new Written(this.#file(one.name)),
      streams: [one],
      interval: 100,
      timeout: 1000,
    }));
  }

  protected async *extract(configuration: { readonly stream: Stream }) {
    const { name } = configuration.stream;
    const listed: unknown = JSON.parse(await readFile(this.#file(name), 'utf8'));
    if (!Array.isArray(listed)) throw new TypeError(name + '.json is a list');
    for (const entry of listed) {
      if (typeof entry !== 'object' || entry === null)
        throw new TypeError('Each entry in ' + name + '.json is an object');
      yield { stream: name, data: entry };
    }
  }
}

export default class LibraryConnector extends Connector {
  readonly datedBy = null;
  protected readonly choices: readonly Choice[] = [];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];

  protected sources(): readonly [Source] {
    return [new LibrarySource(this.host.home)];
  }
}
`,
  );
  const albums = join(mac.path, 'Pictures/albums.json');
  const photos = join(mac.path, 'Pictures/photos.json');
  await mkdir(join(mac.path, 'Pictures'));
  await writeFile(albums, JSON.stringify([{ id: 'a1' }]));
  await writeFile(photos, JSON.stringify([{ id: 'p1' }, 'not a photo']));
  assert.equal(
    (await cli(mac.path, 'setup', '--connector', 'library')).exitCode,
    0,
  );
  const status = async () => {
    const shown = await cli(mac.path, 'status', '--json');
    assert.equal(shown.exitCode, 0, shown.stderr);
    const rows: ConnectorStatus[] = JSON.parse(shown.stdout);
    const row = rows.find(({ connector }) => connector === 'library');
    assert.ok(row, shown.stdout);
    return row;
  };
  const read = (line: Record<string, unknown>, stream: string) =>
    line.connector === 'library' &&
    Array.isArray(line.streams) &&
    line.streams.some((copy) => copy.stream === stream);
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  await watch.prints((line) => read(line, 'photos'), t.signal);
  await watch.prints((line) => read(line, 'albums'), t.signal);
  const before = watch.printed().length;
  const since = (count: number) => watch.printed().slice(count);

  await writeFile(albums, JSON.stringify([{ id: 'a1' }, { id: 'a2' }]));
  await watch.prints(
    () => since(before).some((line) => read(line, 'albums')),
    t.signal,
  );
  const later = since(before);
  assert.ok(
    later.every((line) => !read(line, 'photos')),
    JSON.stringify(later),
  );
  assert.deepEqual(
    later
      .filter((line) => line.connector === 'library')
      .map(({ status }) => status),
    ['succeeded'],
  );
  const hidden = await status();
  assert.equal(hidden.state, 'partial', JSON.stringify(hidden));
  assert.match(String(hidden.error), /photos/);
  assert.match(String(hidden.error), /Each entry in photos\.json is an object/);
  assert.doesNotMatch(String(hidden.error), /albums/);

  const fixed = watch.printed().length;
  await writeFile(photos, JSON.stringify([{ id: 'p1' }]));
  await watch.prints(
    () =>
      since(fixed).some(
        (line) => read(line, 'photos') && line.status === 'succeeded',
      ),
    t.signal,
  );
  const cleared = await status();
  assert.equal(cleared.state, 'succeeded', JSON.stringify(cleared));
  assert.equal(cleared.error, null);
});

test('a pass that fails with an error its sync history never recorded makes sync exit 1 naming it, though the error aggregates others', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  // Photos as a connector whose source cannot say what a pass reads.
  const photos = join(
    mac.path,
    'Library/Application Support/Context Compiler/Connectors/photos/photos-connector.ts',
  );
  const coverage =
    "    return { description: 'every photo in photos.json', selection: {} };";
  const source = await readFile(photos, 'utf8');
  assert.ok(
    source.includes(coverage),
    'the Photos fixture declares its coverage another way',
  );
  await writeFile(
    photos,
    source.replace(
      coverage,
      "    throw new AggregateError([new Error('no album')], 'Photos cannot say what it reads');",
    ),
  );
  await cli(mac.path, 'setup', '--connector', 'photos');

  const synced = await cli(mac.path, 'sync');
  const status = await cli(mac.path, 'status', '--json');

  assert.equal(synced.exitCode, 1, synced.stdout);
  assert.match(synced.stderr, /Photos cannot say what it reads/);
  assert.equal(status.exitCode, 0, status.stderr);
  const [row] = JSON.parse(status.stdout);
  assert.equal(row.state, 'failed');
  assert.match(row.error, /^Photos cannot say what it reads/);
});

test('after a sync whose import can no longer write its database, status shows that connector failed, not its last pass, and sync exits 1 naming it', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  await cli(mac.path, 'setup', '--connector', 'photos');
  await cli(mac.path, 'sync');
  const [{ database }] = JSON.parse(
    (await cli(mac.path, 'status', '--json')).stdout,
  );
  // As when a reader keeps the database busy past the timeout or the disk is
  // full: the import's sync history cannot install itself, so no pass begins
  // to record why.
  await chmod(database, 0o444);

  const synced = await cli(mac.path, 'sync');
  const status = await cli(mac.path, 'status', '--json');

  assert.equal(synced.exitCode, 1, synced.stdout);
  assert.match(synced.stderr, /attempt to write a readonly database/);
  assert.equal(status.exitCode, 0, status.stderr);
  const [photos] = JSON.parse(status.stdout);
  assert.equal(photos.state, 'failed');
  assert.match(photos.error, /^attempt to write a readonly database/);
});

test('a connector whose import fails before a pass can record it fails alone: the other connectors finish and show their passes, and sync exits 1 naming the error', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotes(mac.path);
  await withConnectors(mac.path);
  await cli(mac.path, 'setup', '--connector', 'photos', '--connector', 'notes');
  await cli(mac.path, 'sync');
  const photos = JSON.parse(
    (await cli(mac.path, 'status', '--json')).stdout,
  ).find(({ connector }: { connector: string }) => connector === 'photos');
  // Photos' sync history cannot install itself, so no pass begins to record
  // why, as with a database another reader keeps busy.
  await chmod(photos.database, 0o444);

  const synced = await cli(mac.path, 'sync', '--json');

  assert.equal(synced.exitCode, 1, synced.stdout);
  assert.match(synced.stderr, /attempt to write a readonly database/);
  assert.deepEqual(
    lines(synced.stdout).map(({ connector, status }) => [connector, status]),
    [['notes', 'succeeded']],
  );
});

test('sync watch exits 1 and names the error when an import’s sync history cannot record a pass, though another connector keeps watching', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  const history = await withSafari(mac.path);
  await withConnectors(mac.path);
  await cli(
    mac.path,
    'setup',
    '--connector',
    'safari',
    '--connector',
    'photos',
  );
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  await watch.prints(({ connector }) => connector === 'safari', t.signal);
  await watch.prints(({ connector }) => connector === 'photos', t.signal);
  // No operation makes the history fail; a table dropped under it does.
  {
    using imported = openDatabase(
      JSON.parse((await cli(mac.path, 'status', '--json')).stdout).find(
        ({ connector }: { connector: string }) => connector === 'safari',
      ).database,
      { journal: new PersistentWriteAheadLog() },
    );
    imported.exec('DROP TABLE "_elt_extraction_coverage"');
  }

  visit(history, '2026-04-04T00:00:00Z');
  const ended = await watch.exited;
  assert.equal(ended.exitCode, 1, ended.stdout);
  assert.match(ended.stderr, /no such table: _elt_extraction_coverage/);
  // The history could not record it, so status still has it once the
  // watch is gone.
  const status = await cli(mac.path, 'status', '--json');
  assert.equal(status.exitCode, 0, status.stderr);
  const safari = JSON.parse(status.stdout).find(
    ({ connector }: { connector: string }) => connector === 'safari',
  );
  assert.equal(safari.state, 'failed');
  assert.match(safari.error, /no such table: _elt_extraction_coverage/);
});

test('sync watch in a terminal says it watches between passes, and Ctrl-C stops it', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withSafari(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  const watch = terminal(t, mac.path, 'sync', 'watch');
  try {
    await watch.shows(' streams · ');
    // The spinner comes back after the pass's line, not only before it.
    const sincePass = () =>
      watch.screen.slice(watch.screen.lastIndexOf(' streams · '));
    await waitFor(
      () =>
        assert.ok(
          sincePass().includes('Watching for changes'),
          `no spinner after the pass:\n${watch.screen}`,
        ),
      { signal: t.signal, interval: 100 },
    );

    await watch.type(ctrlC);
    const ended = await watch.exited;

    assert.equal(ended, 'SIGINT', watch.screen);
    assert.match(watch.screen, /Safari\s+[\d,]+ rows · \d+ streams/);
    assert.match(watch.screen, /Stopped watching/);
  } finally {
    watch.child.kill('SIGKILL');
    await watch.exited;
  }
});

test('a sync watch started while a sync runs a pass of the connector waits for that pass, then watches', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withConnectors(mac.path);
  // A pipe the test writes once the watch waits: the sync's Photos read waits
  // on it, so its pass still runs when the watch starts.
  const pictures = join(mac.path, 'Pictures/photos.json');
  await rm(pictures);
  spawnSync('/usr/bin/mkfifo', [pictures]);
  await cli(mac.path, 'setup', '--connector', 'photos');
  await using sync = await started(mac.path, 'sync', '--json');
  await passRunning(mac.path, t.signal);
  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  await watch.prints(({ status }) => status === 'waiting', t.signal);

  await feed(pictures, JSON.stringify([{ id: 'p1', title: 'Beach' }]));
  const synced = await sync.exited;
  // The pipe is read again by the watch's own pass.
  await feed(pictures, JSON.stringify([{ id: 'p2', title: 'Snow' }]));
  await watch.prints(({ status }) => status === 'succeeded', t.signal);
  assert.equal(synced.exitCode, 0, synced.stderr);
  assert.deepEqual(
    watch.printed().map(({ connector, status }) => [connector, status]),
    [
      ['photos', 'waiting'],
      ['photos', 'succeeded'],
    ],
  );
  assert.equal(await attempts(mac.path, 'photos'), 2);
});

// The user's call history, where callhistoryd keeps it under HOME: every table
// the reader reads, as macOS 27's CallHistory model declares it, holding a
// call from August and one from September, each with one participant.
function withCallHistory(mac: string) {
  const directory = join(mac, 'Library/Application Support/CallHistoryDB');
  mkdirSync(directory, { recursive: true });
  using store = openDatabase(join(directory, 'CallHistory.storedata'), {
    journal: new RollbackJournal(),
  });
  store.exec(`
    CREATE TABLE ZCALLDBPROPERTIES ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZTIMER_ALL FLOAT, ZTIMER_INCOMING FLOAT, ZTIMER_LAST FLOAT, ZTIMER_LIFETIME FLOAT, ZTIMER_OUTGOING FLOAT );
    CREATE TABLE ZCALLRECORD ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZANSWERED INTEGER, ZAUTOANSWEREDREASON INTEGER, ZCALLDIRECTORYIDENTITYTYPE INTEGER, ZCALL_CATEGORY INTEGER, ZCALLTYPE INTEGER, ZDISCONNECTED_CAUSE INTEGER, ZFACE_TIME_DATA INTEGER, ZFILTERED_OUT_REASON INTEGER, ZHANDLE_TYPE INTEGER, ZHASMESSAGE INTEGER, ZJUNKCONFIDENCE INTEGER, ZNUMBER_AVAILABILITY INTEGER, ZORIGINATED INTEGER, ZREAD INTEGER, ZSCREENSHARINGTYPE INTEGER, ZUSEDEMERGENCYVIDEOSTREAMING INTEGER, ZVERIFICATIONSTATUS INTEGER, ZWASEMERGENCYCALL INTEGER, ZDATE TIMESTAMP, ZDURATION FLOAT, ZADDRESS VARCHAR, ZBLOCKEDBYEXTENSION VARCHAR, ZIDENTITYEXTENSION VARCHAR, ZISO_COUNTRY_CODE VARCHAR, ZJUNKIDENTIFICATIONCATEGORY VARCHAR, ZLOCATION VARCHAR, ZNAME VARCHAR, ZSERVICE_PROVIDER VARCHAR, ZUNIQUE_ID VARCHAR, ZCONVERSATIONID BLOB, ZIMAGEURL VARCHAR, ZLOCALPARTICIPANTUUID BLOB, ZOUTGOINGLOCALPARTICIPANTUUID BLOB, ZPARTICIPANTGROUPUUID BLOB , ZINITIATOR INTEGER, ZBLOCKEDBYEXTENSIONNAME VARCHAR, ZREMINDERUUID BLOB, ZNEEDEDSCANNOUNCEMENT INTEGER, ZCOMMUNICATIONTRUSTSCORE INTEGER, ZORIGINATINGUITYPE INTEGER, ZORIGINATINGDEVICENAME VARCHAR, ZDIDENABLETRANSLATION INTEGER, ZSAINT_DAVIDS_1 INTEGER, ZSAINT_DAVIDS_2 VARCHAR);
    CREATE TABLE ZEMERGENCYMEDIAITEM ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZEMERGENCYMEDIATYPE INTEGER, ZUPLOADEDFORCALL INTEGER, ZASSETID VARCHAR );
    CREATE TABLE ZHANDLE ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZTYPE INTEGER, ZNORMALIZEDVALUE VARCHAR, ZVALUE VARCHAR );
    CREATE TABLE ZSAINTDAVIDSCOUNTS ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZCOUNT INTEGER, ZTYPE INTEGER, ZCALL INTEGER );
    CREATE TABLE Z_2REMOTEPARTICIPANTHANDLES ( Z_2REMOTEPARTICIPANTCALLS INTEGER, Z_4REMOTEPARTICIPANTHANDLES INTEGER, PRIMARY KEY (Z_2REMOTEPARTICIPANTCALLS, Z_4REMOTEPARTICIPANTHANDLES) );
    INSERT INTO ZCALLRECORD (Z_PK, Z_ENT, ZUNIQUE_ID, ZDATE, ZDURATION, ZSERVICE_PROVIDER, ZCALLTYPE, ZCALL_CATEGORY, ZORIGINATED, ZANSWERED)
      VALUES (1, 2, 'CALL-AUGUST', ${appleSeconds('2026-08-20T09:00:00Z')}, 60, 'com.apple.Telephony', 1, 1, 1, 1),
             (2, 2, 'CALL-SEPTEMBER', ${appleSeconds('2026-09-20T09:00:00Z')}, 90, 'com.apple.FaceTime', 16, 1, 0, 1);
    INSERT INTO ZHANDLE (Z_PK, Z_ENT, ZTYPE, ZVALUE, ZNORMALIZEDVALUE)
      VALUES (1, 4, 2, '+15550100100', '+15550100100'), (2, 4, 3, 'ada@example.com', 'ada@example.com');
    INSERT INTO Z_2REMOTEPARTICIPANTHANDLES VALUES (1, 1), (2, 2);
    INSERT INTO ZCALLDBPROPERTIES (Z_PK, Z_ENT, ZTIMER_LIFETIME) VALUES (1, 1, 150);
  `);
}

test('call history syncs from where callhistoryd keeps it, and --since keeps the calls from that day on with their participants', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  withCallHistory(mac.path);

  const setup = await cli(
    mac.path,
    'setup',
    '--connector',
    'call-history',
    '--since',
    '2026-09-01',
  );
  const synced = await cli(mac.path, 'sync');
  const calls = await cli(
    mac.path,
    'query',
    'call-history',
    'SELECT id, kind FROM calls',
    '--json',
  );
  const participants = await cli(
    mac.path,
    'query',
    'call-history',
    'SELECT callId, value FROM call_participants',
    '--json',
  );

  assert.equal(setup.exitCode, 0, setup.stderr);
  assert.equal(synced.exitCode, 0, synced.stdout + synced.stderr);
  assert.equal(lines(synced.stdout)[0].connector, 'call-history');
  assert.deepEqual(JSON.parse(calls.stdout), [
    { id: 'CALL-SEPTEMBER', kind: 'faceTimeAudio' },
  ]);
  assert.deepEqual(JSON.parse(participants.stdout), [
    { callId: 'CALL-SEPTEMBER', value: 'ada@example.com' },
  ]);
});

test('call history with no store under HOME fails its sync saying it is not there, naming no grant', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  assert.equal(
    (await cli(mac.path, 'setup', '--connector', 'call-history')).exitCode,
    0,
  );

  const synced = await cli(mac.path, 'sync');

  assert.equal(synced.exitCode, 1);
  const [pass] = lines(synced.stdout);
  assert.equal(pass.connector, 'call-history');
  assert.equal(pass.status, 'failed');
  assert.match(pass.error, /is not there\./);
  assert.doesNotMatch(pass.error, /Turn on|Full Disk Access/);
});

// A folder of HOME that macOS keeps from the CLI: no one but root can list
// it, as under a privacy denial. Disposing gives it back to its owner, so the
// temporary HOME can be removed.
function withheld(directory: string) {
  mkdirSync(directory, { recursive: true });
  chmodSync(directory, 0o000);
  return { [Symbol.dispose]: () => chmodSync(directory, 0o700) };
}

test(
  'call history that macOS keeps from the CLI fails its sync and status with the store’s remedy once, naming the client that macOS charges',
  { skip: process.platform === 'win32' || process.getuid?.() === 0 },
  async () => {
    await using mac = await new TemporaryFiles().directory('cli-e2e-', {
      parent: homes,
    });
    withCallHistory(mac.path);
    assert.equal(
      (await cli(mac.path, 'setup', '--connector', 'call-history')).exitCode,
      0,
    );
    using _withheld = withheld(
      join(mac.path, 'Library/Application Support/CallHistoryDB'),
    );
    const synced = await cli(mac.path, 'sync');
    const status = await cli(mac.path, 'status', '--json');

    // The CLI runs as a child of this test, so macOS charges it to the same
    // client as the test, which @zukhruf/tcc finds.
    const remedy = new FullDiskAccess().remedy(
      Client.responsibleFor(process.pid),
    );
    assert.equal(synced.exitCode, 1);
    const [pass] = lines(synced.stdout);
    assert.equal(pass.status, 'failed');
    assert.ok(pass.error.endsWith(`cannot be read. ${remedy}`), pass.error);
    // elt names each distinct failure once, with the copies that failed with
    // it, so the remedy of the store appears once; nothing else tells the
    // user what to turn on.
    assert.equal(pass.error.split('Turn on').length, 2, pass.error);
    // Status names the streams whose latest attempt failed, each distinct
    // failure once with its streams, so the remedy appears once there too.
    const [shown] = JSON.parse(status.stdout);
    assert.match(
      shown.error,
      /^callParticipants, callTimers, calls, emergencyMediaItems, saintDavidsCounts: The call history store at /,
    );
    assert.ok(shown.error.endsWith(`cannot be read. ${remedy}`), shown.error);
    assert.equal(shown.error.split('Turn on').length, 2, shown.error);
  },
);

// The user's Notification Center, where usernoted keeps it under HOME: the
// tables the reader reads, as macOS 27's usernoted declares them, holding a
// notification from September and one from October.
async function withNotificationCenter(mac: string) {
  const directory = join(
    mac,
    'Library/Group Containers/group.com.apple.usernoted/db2',
  );
  mkdirSync(directory, { recursive: true });
  const deliveries = [
    [
      '1A000000-0000-4000-8000-000000000001',
      '2026-09-20T09:00:00Z',
      'Old news',
    ],
    ['2B000000-0000-4000-8000-000000000002', '2026-10-06T09:00:00Z', 'Lunch?'],
  ] as const;
  using store = openDatabase(join(directory, 'db'), {
    journal: new RollbackJournal(),
  });
  store.exec(`
    CREATE TABLE app (app_id INTEGER PRIMARY KEY, identifier VARCHAR, badge INTEGER NULL);
    CREATE TABLE record (rec_id INTEGER PRIMARY KEY, app_id INTEGER, uuid BLOB, data BLOB, request_date REAL, request_last_date REAL, delivered_date REAL, presented Bool, style INTEGER, snooze_fire_date REAL);
    CREATE TABLE categories (app_id INTEGER PRIMARY KEY, categories BLOB);
    INSERT INTO app VALUES (1, 'com.apple.mobilesms', 1);
  `);
  for (const [index, [id, delivered, title]] of deliveries.entries()) {
    const uuid = Uint8Array.fromHex(id.replaceAll('-', ''));
    store
      .prepare(
        'INSERT INTO record (rec_id, app_id, uuid, data, delivered_date, presented, style) VALUES (?, 1, ?, ?, ?, 0, 1)',
      )
      .run(
        index + 1,
        uuid,
        await binaryPlist(directory, {
          app: 'com.apple.MobileSMS',
          uuid,
          date: appleSeconds(delivered),
          styl: 1,
          req: { titl: title, body: 'From Sam', iden: `message-${index}` },
        }),
        appleSeconds(delivered),
      );
  }
}

test('notification center syncs from where usernoted keeps it, and --since keeps the notifications delivered from that day on', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withNotificationCenter(mac.path);

  const setup = await cli(
    mac.path,
    'setup',
    '--connector',
    'notification-center',
    '--since',
    '2026-10-01',
  );
  const synced = await cli(mac.path, 'sync');
  const notifications = await cli(
    mac.path,
    'query',
    'notification-center',
    'SELECT id, uuid, bundleId, title FROM notifications',
    '--json',
  );

  assert.equal(setup.exitCode, 0, setup.stderr);
  assert.equal(synced.exitCode, 0, synced.stdout + synced.stderr);
  assert.equal(lines(synced.stdout)[0].connector, 'notification-center');
  assert.deepEqual(JSON.parse(notifications.stdout), [
    {
      id: 2,
      uuid: '2B000000-0000-4000-8000-000000000002',
      bundleId: 'com.apple.MobileSMS',
      title: 'Lunch?',
    },
  ]);
});

// The user's Wallet, where passd keeps it under HOME: the columns the reader
// reads, typed as macOS 27's passd declares them, and one boarding pass's
// bundle.
function withWallet(mac: string) {
  const directory = join(mac, 'Library/Passes');
  const bundle = join(directory, 'Cards/Rj5JgNLqUsLcgX514jcGtHwF+aI=.pkpass');
  mkdirSync(bundle, { recursive: true });
  const pass = JSON.stringify({
    formatVersion: 1,
    passTypeIdentifier: 'pass.com.example.airline',
    serialNumber: 'BP-845',
    teamIdentifier: 'TEAM123456',
    organizationName: 'Example Air',
    description: 'Boarding pass',
    barcodes: [
      {
        format: 'PKBarcodeFormatQR',
        message: 'M1RIVERA/SAM E9U5XWF KULDOHEA 0845',
        messageEncoding: 'iso-8859-1',
      },
    ],
    boardingPass: {
      transitType: 'PKTransitTypeAir',
      headerFields: [{ key: 'boarding-gate', label: 'GATE', value: 'C1' }],
    },
  });
  writeFileSync(join(bundle, 'pass.json'), pass);
  writeFileSync(
    join(bundle, 'manifest.json'),
    JSON.stringify({
      'pass.json': hash('sha1', pass),
    }),
  );
  using store = openDatabase(join(directory, 'passes23.sqlite'), {
    journal: new RollbackJournal(),
  });
  store.exec(`
    CREATE TABLE "pass" ("pid" INTEGER, "unique_id" TEXT NOT NULL, "pass_type_pid" INTEGER NOT NULL, "serial_number" TEXT NOT NULL, "signing_date" INTEGER, "ingested_date" INTEGER, "modified_date" INTEGER, PRIMARY KEY (pid));
    CREATE TABLE pass_annotations (pass_pid INTEGER, sorting_state INTEGER, archived_timestamp INTEGER, PRIMARY KEY (pass_pid));
    CREATE TABLE cloud_store_zone (pid INTEGER, container_database_pid INTEGER, zone_name TEXT, zone_owner TEXT, token_data BLOB, subscription_id TEXT, fetch_timestamp INTEGER, did_finish_initial_sync INTEGER, PRIMARY KEY (pid));
    INSERT INTO pass VALUES (1, 'Rj5JgNLqUsLcgX514jcGtHwF+aI=', 1, 'BP-845', 779580466, 779621300.66, 779621300.97);
    INSERT INTO pass_annotations VALUES (1, 0, NULL);
  `);
}

test('sync watch reads the files an import stores, with no command of its own', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  withWallet(mac.path);
  // The pass's icon, a 1x1 PNG its signed manifest lists, as passd keeps it.
  const bundle = join(
    mac.path,
    'Library/Passes/Cards/Rj5JgNLqUsLcgX514jcGtHwF+aI=.pkpass',
  );
  const icon = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  writeFileSync(join(bundle, 'icon.png'), icon);
  const manifest = JSON.parse(
    readFileSync(join(bundle, 'manifest.json'), 'utf8'),
  );
  writeFileSync(
    join(bundle, 'manifest.json'),
    JSON.stringify({
      ...manifest,
      'icon.png': hash('sha1', icon),
    }),
  );
  const setup = await cli(mac.path, 'setup', '--connector', 'wallet');
  assert.equal(setup.exitCode, 0, setup.stderr);

  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  await watch.prints(({ connector }) => connector === 'wallet', t.signal);
  // Reading the text is a step no host prints, so a reader asks for it.
  const read = () =>
    cli(
      mac.path,
      'query',
      'wallet',
      `SELECT i.name, t.status FROM pass_images i
         JOIN attachment_text t ON t.ref = i.attachmentRef`,
      '--json',
    );

  const found = await waitFor(
    async () => {
      const answer = await read();
      assert.ok(
        answer.exitCode === 0 && answer.stdout.trim() !== '[]',
        `no text was read:\n${answer.stdout}${answer.stderr}`,
      );
      return answer;
    },
    // Vision compiles its models on the first run of a new helper binary,
    // which took 85 s here and up to about 195 s (VisionWorker in elt), so the
    // wait sits above that and under the test's 240 s limit (#3427).
    { signal: t.signal, interval: 1000 },
  );

  assert.deepEqual(JSON.parse(found.stdout), [
    { name: 'icon', status: 'empty' },
  ]);
});

test('sync watch exits 1 with the pool’s message once a newer host deprecated the OCR pool of its files, and status shows no connection failure, so launchd starts it again on the newer code', async (t) => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  withWallet(mac.path);
  const bundle = join(
    mac.path,
    'Library/Passes/Cards/Rj5JgNLqUsLcgX514jcGtHwF+aI=.pkpass',
  );
  const icon = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  writeFileSync(join(bundle, 'icon.png'), icon);
  const manifest = JSON.parse(
    readFileSync(join(bundle, 'manifest.json'), 'utf8'),
  );
  writeFileSync(
    join(bundle, 'manifest.json'),
    JSON.stringify({ ...manifest, 'icon.png': hash('sha1', icon) }),
  );
  const setup = await cli(mac.path, 'setup', '--connector', 'wallet');
  assert.equal(setup.exitCode, 0, setup.stderr);
  // A newer host started on this Mac: the pool store under HOME holds the
  // next revision of the OCR kind, as that host's Pool leaves it.
  const { name, revision, policy, retryLimit, expireInSeconds } = visionKind;
  {
    await using newer = new Pool({
      kind: new WorkerKind<VisionRead, VisionText>({
        name,
        revision: revision + 1,
        policy,
        retryLimit,
        expireInSeconds,
      }),
      store: computerStore({ HOME: mac.path }),
      clock: globalThis,
    });
    // A read waits for the start of the Pool, which creates the queue of its
    // revision in the store.
    await newer.stats();
  }

  await using watch = await started(mac.path, 'sync', 'watch', '--json');
  const exited = await Promise.race([
    watch.exited,
    new Promise<never>((_, reject) =>
      t.signal.addEventListener('abort', () => reject(t.signal.reason)),
    ),
  ]);
  const status = await cli(mac.path, 'status', '--json');

  // The program shows the usage of the command after any error, so the
  // error is the first line of stderr.
  assert.deepEqual(
    { status: exited.exitCode, error: exited.stderr.split('\n')[0] },
    {
      status: 1,
      error: `error: Revision ${revision} of the kind ${name} is deprecated: the store holds revision ${revision + 1}. Update the host.`,
    },
  );
  assert.equal(status.exitCode, 0, status.stderr);
  const rows: ConnectorStatus[] = JSON.parse(status.stdout);
  const wallet = rows.find(({ connector }) => connector === 'wallet');
  assert.deepEqual(
    { state: wallet?.state, error: wallet?.error },
    { state: 'succeeded', error: null },
  );
});

test('wallet syncs the passes where passd keeps them, with their fields', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  withWallet(mac.path);

  const setup = await cli(mac.path, 'setup', '--connector', 'wallet');
  const synced = await cli(mac.path, 'sync');
  const passes = await cli(
    mac.path,
    'query',
    'wallet',
    'SELECT organizationName, style FROM passes',
    '--json',
  );
  const fields = await cli(
    mac.path,
    'query',
    'wallet',
    'SELECT label, value FROM pass_fields',
    '--json',
  );

  assert.equal(setup.exitCode, 0, setup.stderr);
  assert.equal(synced.exitCode, 0, synced.stdout + synced.stderr);
  assert.equal(lines(synced.stdout)[0].connector, 'wallet');
  assert.deepEqual(JSON.parse(passes.stdout), [
    { organizationName: 'Example Air', style: 'boardingPass' },
  ]);
  assert.deepEqual(JSON.parse(fields.stdout), [{ label: 'GATE', value: 'C1' }]);
});

// The Slack app's store as it leaves it: Chromium's IndexedDB for
// app.slack.com, holding the workspace's client state.
async function withSlack(mac: string) {
  await new IndexedDBWriter(
    join(
      mac,
      'Library/Containers/com.tinyspeck.slackmacgap/Data/Library/Application Support/Slack/IndexedDB/https_app.slack.com_0.indexeddb.leveldb',
    ),
  ).save([
    {
      database: 'reduxPersistence',
      objectStore: 'reduxPersistenceStore',
      key: 'persist:slack-client-T1-U1',
      value: {
        selfTeamIds: { teamId: 'T1' },
        teams: {
          T1: { id: 'T1', name: 'January', domain: 'january', plan: '' },
        },
        channels: {
          C1: { id: 'C1', name: 'general', is_channel: true, is_member: true },
        },
        members: {
          U1: { id: 'U1', name: 'ezz', real_name: 'Ezz', profile: {} },
        },
        messages: {
          C1: {
            '1758445200.000100': {
              type: 'message',
              ts: '1758445200.000100',
              user: 'U1',
              text: 'before',
            },
            '1790000000.000100': {
              type: 'message',
              ts: '1790000000.000100',
              user: 'U1',
              text: 'after',
            },
          },
        },
        channelHistory: {
          C1: {
            slices: [
              {
                start: '1758445200.000100',
                end: '1790000000.000100',
                timestamps: ['1758445200.000100', '1790000000.000100'],
              },
            ],
          },
        },
      },
    },
  ]);
}

test('slack syncs from the store the Slack app keeps, and --since keeps the messages sent from that day on', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withSlack(mac.path);

  const setup = await cli(
    mac.path,
    'setup',
    '--connector',
    'slack',
    '--since',
    '2026-01-01',
  );
  const synced = await cli(mac.path, 'sync');
  const messages = await cli(
    mac.path,
    'query',
    'slack',
    'SELECT channelId, ts, sentAt, text FROM messages',
    '--json',
  );

  assert.equal(setup.exitCode, 0, setup.stderr);
  assert.equal(synced.exitCode, 0, synced.stdout + synced.stderr);
  assert.equal(lines(synced.stdout)[0].connector, 'slack');
  assert.deepEqual(JSON.parse(messages.stdout), [
    {
      channelId: 'C1',
      ts: '1790000000.000100',
      sentAt: '2026-09-21T14:13:20.000100Z',
      text: 'after',
    },
  ]);
});

// Chromium's time: microseconds since 1601-01-01 UTC.
const chromiumMicros = (iso: string) =>
  (BigInt(Date.parse(iso)) + 11_644_473_600_000n) * 1000n;

// Dia's data as it leaves it: Local State names two profiles, Personal in
// Default and Work in Profile 1, each with a History at version 70 holding
// one visit, Personal with Bookmarks; and the tabs Dia archived of each
// profile, in StorableAutoArchive.json, dated in seconds since 2001.
async function withDia(mac: string) {
  const support = join(mac, 'Library/Application Support/Dia');
  const root = join(support, 'User Data');
  const profiles = [
    { folder: 'Default', name: 'Personal', url: 'https://personal.example/' },
    { folder: 'Profile 1', name: 'Work', url: 'https://work.example/' },
  ];
  await mkdir(root, { recursive: true });
  await writeFile(
    join(root, 'Local State'),
    JSON.stringify({
      profile: {
        info_cache: Object.fromEntries(
          profiles.map(({ folder, name }) => [folder, { name }]),
        ),
      },
    }),
  );
  const visited = chromiumMicros('2026-10-01T08:00:00Z');
  for (const { folder, url } of profiles) {
    await mkdir(join(root, folder));
    using history = openDatabase(join(root, folder, 'History'), {
      journal: new RollbackJournal(),
    });
    history.exec(`
CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
INSERT INTO meta VALUES ('version', '70'), ('last_compatible_version', '69');
CREATE TABLE urls(id INTEGER PRIMARY KEY AUTOINCREMENT,url LONGVARCHAR,title LONGVARCHAR,visit_count INTEGER DEFAULT 0 NOT NULL,typed_count INTEGER DEFAULT 0 NOT NULL,last_visit_time INTEGER NOT NULL,hidden INTEGER DEFAULT 0 NOT NULL);
CREATE TABLE visits(id INTEGER PRIMARY KEY AUTOINCREMENT,url INTEGER NOT NULL,visit_time INTEGER NOT NULL,from_visit INTEGER,external_referrer_url TEXT,transition INTEGER DEFAULT 0 NOT NULL,segment_id INTEGER,visit_duration INTEGER DEFAULT 0 NOT NULL,incremented_omnibox_typed_score BOOLEAN DEFAULT FALSE NOT NULL,opener_visit INTEGER,originator_cache_guid TEXT,originator_visit_id INTEGER,originator_from_visit INTEGER,originator_opener_visit INTEGER,is_known_to_sync BOOLEAN DEFAULT FALSE NOT NULL,consider_for_ntp_most_visited BOOLEAN DEFAULT FALSE NOT NULL,visited_link_id INTEGER DEFAULT 0 NOT NULL,app_id TEXT);
CREATE TABLE visit_source(id INTEGER PRIMARY KEY,source INTEGER NOT NULL);
CREATE TABLE context_annotations(visit_id INTEGER PRIMARY KEY,context_annotation_flags INTEGER NOT NULL,duration_since_last_visit INTEGER,page_end_reason INTEGER,total_foreground_duration INTEGER,browser_type INTEGER DEFAULT 0 NOT NULL,window_id INTEGER DEFAULT -1 NOT NULL,tab_id INTEGER DEFAULT -1 NOT NULL,task_id INTEGER DEFAULT -1 NOT NULL,root_task_id INTEGER DEFAULT -1 NOT NULL,parent_task_id INTEGER DEFAULT -1 NOT NULL,response_code INTEGER DEFAULT 0 NOT NULL);
CREATE TABLE keyword_search_terms (keyword_id INTEGER NOT NULL,url_id INTEGER NOT NULL,term LONGVARCHAR NOT NULL,normalized_term LONGVARCHAR NOT NULL);
CREATE TABLE downloads (id INTEGER PRIMARY KEY,guid VARCHAR NOT NULL,current_path LONGVARCHAR NOT NULL,target_path LONGVARCHAR NOT NULL,start_time INTEGER NOT NULL,received_bytes INTEGER NOT NULL,total_bytes INTEGER NOT NULL,state INTEGER NOT NULL,danger_type INTEGER NOT NULL,interrupt_reason INTEGER NOT NULL,hash BLOB NOT NULL,end_time INTEGER NOT NULL,opened INTEGER NOT NULL,last_access_time INTEGER NOT NULL,transient INTEGER NOT NULL,referrer VARCHAR NOT NULL,site_url VARCHAR NOT NULL,embedder_download_data VARCHAR NOT NULL,tab_url VARCHAR NOT NULL,tab_referrer_url VARCHAR NOT NULL,http_method VARCHAR NOT NULL,by_ext_id VARCHAR NOT NULL,by_ext_name VARCHAR NOT NULL,by_web_app_id VARCHAR NOT NULL,etag VARCHAR NOT NULL,last_modified VARCHAR NOT NULL,mime_type VARCHAR(255) NOT NULL,original_mime_type VARCHAR(255) NOT NULL);
CREATE TABLE downloads_url_chains (id INTEGER NOT NULL,chain_index INTEGER NOT NULL,url LONGVARCHAR NOT NULL, PRIMARY KEY (id, chain_index) );
`);
    history
      .prepare(
        'INSERT INTO urls (id, url, title, visit_count, last_visit_time) VALUES (1, ?, ?, 1, ?)',
      )
      .run(url, url, visited);
    history
      .prepare('INSERT INTO visits (id, url, visit_time) VALUES (1, 1, ?)')
      .run(visited);
  }
  const folder = (id: string, name: string, children: unknown[] = []) => ({
    children,
    date_added: '0',
    date_modified: '0',
    guid: `00000000-0000-4000-8000-00000000000${id}`,
    id,
    name,
    type: 'folder',
  });
  await writeFile(
    join(root, 'Default', 'Bookmarks'),
    JSON.stringify({
      checksum: '0',
      roots: {
        bookmark_bar: folder('1', 'Bookmarks bar', [
          {
            date_added: String(chromiumMicros('2026-03-04T05:06:07Z')),
            guid: '00000000-0000-4000-8000-000000000004',
            id: '4',
            name: 'Personal',
            type: 'url',
            url: 'https://personal.example/',
          },
        ]),
        other: folder('2', 'Other bookmarks'),
        synced: folder('3', 'Mobile bookmarks'),
      },
      version: 1,
    }),
  );
  // 2026-10-02T09:00:00Z
  const archived = 812_624_400;
  await writeFile(
    join(support, 'StorableAutoArchive.json'),
    JSON.stringify({
      version: 2,
      containers: profiles.map(({ folder, url }, index) => ({
        id: { profile: { _0: folder } },
        archivedTabs: [
          {
            id: `1A000000-0000-4000-8000-00000000000${index}`,
            title: url,
            variant: { webContent: { _0: url } },
            archiveDate: archived,
            spaceID: '5A000000-0000-4000-8000-000000000001',
            url,
          },
        ],
      })),
    }),
  );
}

test('dia loads its Chromium history and the tabs it archived into one import with one pass, narrowed alike by the profile setup chose', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withDia(mac.path);

  const setup = await cli(
    mac.path,
    'setup',
    '--connector',
    'dia',
    '--collection',
    'Default',
  );
  const synced = await cli(mac.path, 'sync');
  const status = await cli(mac.path, 'status', '--json');
  const tables = await cli(mac.path, 'query', 'dia', '--tables', '--json');
  const visits = await cli(
    mac.path,
    'query',
    'dia',
    'SELECT profileId, visitedAt FROM history_visits',
    '--json',
  );
  const tabs = await cli(
    mac.path,
    'query',
    'dia',
    'SELECT profileId, url, archivedAt FROM archived_tabs',
    '--json',
  );
  const again = await cli(mac.path, 'sync');

  // Each stream of the sync's lines for dia, with what it wrote and deleted.
  const passes = (stdout: string) =>
    Object.fromEntries(
      lines(stdout)
        .filter(({ connector }) => connector === 'dia')
        .flatMap(({ streams }) => streams)
        .map(({ stream, written, deleted }) => [stream, [written, deleted]]),
    );
  assert.equal(setup.exitCode, 0, setup.stderr);
  assert.equal(synced.exitCode, 0, synced.stdout + synced.stderr);
  // One line for the import, though Dia's connector reads two sources.
  assert.deepEqual(
    lines(synced.stdout)
      .filter(({ connector }) => connector === 'dia')
      .map(({ status }) => status),
    ['succeeded'],
  );
  assert.deepEqual(passes(synced.stdout), {
    archivedTabs: [1, 0],
    bookmarks: [4, 0],
    downloads: [0, 0],
    historyItems: [1, 0],
    historyVisits: [1, 0],
    profiles: [1, 0],
    searchTerms: [0, 0],
  });
  assert.deepEqual(
    JSON.parse(tables.stdout).map(({ view }: { view: string }) => view),
    [
      'archived_tabs',
      'bookmarks',
      'downloads',
      'history_items',
      'history_visits',
      'profiles',
      'search_terms',
    ],
  );
  assert.deepEqual(JSON.parse(visits.stdout), [
    { profileId: 'Default', visitedAt: '2026-10-01T08:00:00.000000Z' },
  ]);
  assert.deepEqual(JSON.parse(tabs.stdout), [
    {
      profileId: 'Default',
      url: 'https://personal.example/',
      archivedAt: '2026-10-02T09:00:00.000000Z',
    },
  ]);
  const dia = JSON.parse(status.stdout).find(
    ({ connector }: { connector: string }) => connector === 'dia',
  );
  assert.equal(dia.state, 'succeeded', status.stdout);
  assert.equal(dia.selection, '1 profile');
  assert.deepEqual(
    dia.streams.map(
      ({ stream, state }: { stream: string; state: string }) =>
        `${stream} ${state}`,
    ),
    [
      'archivedTabs succeeded',
      'bookmarks succeeded',
      'downloads succeeded',
      'historyItems succeeded',
      'historyVisits succeeded',
      'profiles succeeded',
      'searchTerms succeeded',
    ],
  );
  assert.equal(again.exitCode, 0, again.stdout + again.stderr);
  assert.deepEqual(passes(again.stdout), {
    archivedTabs: [0, 0],
    bookmarks: [0, 0],
    downloads: [0, 0],
    historyItems: [0, 0],
    historyVisits: [0, 0],
    profiles: [0, 0],
    searchTerms: [0, 0],
  });
});

test('dia whose archive a Dia update left in a format the import does not know loads its history, and status shows the import partial, naming the archive', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withDia(mac.path);
  const archive = join(
    mac.path,
    'Library/Application Support/Dia/StorableAutoArchive.json',
  );
  await writeFile(archive, JSON.stringify({ version: 3, containers: [] }));
  const setup = await cli(mac.path, 'setup', '--connector', 'dia');

  const synced = await cli(mac.path, 'sync');
  const status = await cli(mac.path, 'status', '--json');
  const visits = await cli(
    mac.path,
    'query',
    'dia',
    'SELECT profileId FROM history_visits ORDER BY profileId',
    '--json',
  );

  assert.equal(setup.exitCode, 0, setup.stderr);
  assert.equal(synced.exitCode, 1, synced.stdout + synced.stderr);
  // The sync's one line for the import says what status says: partial.
  assert.deepEqual(
    lines(synced.stdout)
      .filter(({ connector }) => connector === 'dia')
      .map(({ status }) => status),
    ['partial'],
  );
  const dia = JSON.parse(status.stdout).find(
    ({ connector }: { connector: string }) => connector === 'dia',
  );
  assert.equal(dia.state, 'partial', status.stdout);
  assert.match(
    dia.error,
    /Dia's archive at .*StorableAutoArchive\.json is not in a known format: version is 3, not 2\./,
  );
  assert.deepEqual(
    dia.streams.map(
      ({ stream, state }: { stream: string; state: string }) =>
        `${stream} ${state}`,
    ),
    [
      'archivedTabs failed',
      'bookmarks succeeded',
      'downloads succeeded',
      'historyItems succeeded',
      'historyVisits succeeded',
      'profiles succeeded',
      'searchTerms succeeded',
    ],
  );
  assert.deepEqual(JSON.parse(visits.stdout), [
    { profileId: 'Default' },
    { profileId: 'Profile 1' },
  ]);
});

// The Teams app's store as its web client leaves it: Chromium's IndexedDB for
// teams.microsoft.com, one database per manager of one signed-in account,
// holding its organization's domains, a chat with two of its messages and the
// span of the chat it loaded, and a team with no name and one channel.
async function withTeams(mac: string) {
  const tenant = '7c1b6a4e-0d2f-4a8e-9b3c-5e6f7a8b9c0d';
  const user = '3f2e1d0c-4b5a-4968-8776-a5b4c3d2e1f0';
  const chat = '19:ada-chat@thread.v2';
  const database = (manager: string) =>
    `Teams:${manager}:react-web-client:${tenant}:${user}:en-us`;
  const message = (sent: string, content: string) => {
    const id = String(Date.parse(sent));
    return {
      conversationId: chat,
      replyChainId: id,
      messageMap: {
        [`8:orgid:${user}_${id}`]: {
          id,
          conversationId: chat,
          parentMessageId: id,
          messageType: 'RichText/Html',
          contentType: 'Text',
          originalArrivalTime: Date.parse(sent),
          creator: `8:orgid:${user}`,
          imDisplayName: 'Ezz',
          content,
          properties: {},
          isSentByCurrentUser: true,
        },
      },
    };
  };
  await new IndexedDBWriter(
    join(
      mac,
      'Library/Containers/com.microsoft.teams2/Data/Library/Application Support/Microsoft/MSTeams/EBWebView/WV2Profile_tfw/IndexedDB/https_teams.microsoft.com_0.indexeddb.leveldb',
    ),
  ).save([
    {
      database: database('tenant-manager'),
      objectStore: 'tenant',
      key: 'domains',
      value: { category: 'domains', value: ['contoso.com'] },
    },
    ...[
      {
        id: '19:design-general@thread.tacv2',
        type: 'Space',
        teamId: '19:design-general@thread.tacv2',
        threadProperties: { tenantid: tenant },
      },
      {
        id: '19:design-reviews@thread.tacv2',
        type: 'Topic',
        teamId: '19:design-general@thread.tacv2',
        threadProperties: { topic: 'reviews', tenantid: tenant },
      },
    ].map((value) => ({
      database: database('conversation-manager'),
      objectStore: 'conversations',
      key: value.id,
      value: { ...value, properties: {} },
    })),
    {
      database: database('conversation-manager'),
      objectStore: 'conversations',
      key: chat,
      value: {
        id: chat,
        type: 'Chat',
        lastMessageTimeUtc: Date.parse('2026-09-21T10:00:00.000Z'),
        threadProperties: { topic: 'Release', tenantid: tenant },
        properties: {},
      },
    },
    ...[
      message('2026-08-30T10:00:00.000Z', '<p>before</p>'),
      message('2026-09-21T10:00:00.000Z', '<p>after</p>'),
    ].map((value) => ({
      database: database('replychain-manager'),
      objectStore: 'replychains',
      key: value.replyChainId,
      value,
    })),
    {
      database: database('syncstate-manager'),
      objectStore: 'syncstates',
      key: chat,
      value: {
        id: chat,
        chatServiceStartOfSyncWindow: Date.parse('2026-08-01T00:00:00.000Z'),
        chatServiceEndOfSyncWindow: Date.parse('2026-09-30T00:00:00.000Z'),
      },
    },
  ]);
}

test('teams syncs from the store the Teams app keeps, and --since keeps the messages sent from that day on', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withTeams(mac.path);

  const setup = await cli(
    mac.path,
    'setup',
    '--connector',
    'teams',
    '--since',
    '2026-09-01',
  );
  const synced = await cli(mac.path, 'sync');
  const messages = await cli(
    mac.path,
    'query',
    'teams',
    'SELECT conversationId, sentAt, content FROM messages',
    '--json',
  );

  assert.equal(setup.exitCode, 0, setup.stderr);
  assert.equal(synced.exitCode, 0, synced.stdout + synced.stderr);
  assert.equal(lines(synced.stdout)[0].connector, 'teams');
  assert.deepEqual(JSON.parse(messages.stdout), [
    {
      conversationId: '19:ada-chat@thread.v2',
      sentAt: '2026-09-21T10:00:00.000Z',
      content: '<p>after</p>',
    },
  ]);
});

test('teams with no store of the Teams app under HOME fails its sync saying it is not there, naming no grant', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  assert.equal(
    (await cli(mac.path, 'setup', '--connector', 'teams')).exitCode,
    0,
  );

  const synced = await cli(mac.path, 'sync');

  assert.equal(synced.exitCode, 1);
  const [pass] = lines(synced.stdout);
  assert.equal(pass.connector, 'teams');
  assert.equal(pass.status, 'failed');
  assert.match(pass.error, /is not there\. Open Teams, sign in/);
  assert.doesNotMatch(pass.error, /Turn on|Full Disk Access/);
});

test('teams options name the account by its organization’s domain, a team without a name by its ID and its channels after it', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  await withTeams(mac.path);

  const listed = await cli(mac.path, 'options', 'teams', '--json');

  assert.equal(listed.exitCode, 0, listed.stderr);
  assert.deepEqual(
    JSON.parse(listed.stdout).map(
      ({ title, options }: { title: string; options: { label: string }[] }) => [
        title,
        options.map(({ label }) => label).sort(),
      ],
    ),
    [
      ['accounts', ['contoso.com']],
      [
        'conversations',
        ['Release', 'team / reviews', 'team 19:design-general@thread.tacv2'],
      ],
    ],
  );
});

test('a Mac copied to another home resumes its imports from their checkpoints, with no reload', async () => {
  await using scratch = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });
  const before = join(scratch.path, 'ada');
  const after = join(scratch.path, 'grace');
  await mkdir(before);
  await withNotes(before);
  withWallet(before);
  const setup = await cli(
    before,
    'setup',
    '--connector',
    'notes',
    '--connector',
    'wallet',
    '--json',
  );
  assert.equal(setup.exitCode, 0, setup.stderr);
  const first = await cli(before, 'sync', '--json');
  assert.equal(first.exitCode, 0, first.stdout + first.stderr);

  // Migration Assistant copies the home, the apps' stores and the imports
  // with it, to a Mac whose user has another name; the old Mac is gone.
  await cp(before, after, { recursive: true });
  await rm(before, { recursive: true });
  const synced = await cli(after, 'sync', '--json');

  assert.equal(synced.exitCode, 0, synced.stdout + synced.stderr);
  // The passes run at once, and each prints when it ends.
  assert.deepEqual(
    lines(synced.stdout)
      .map(({ connector, status, streams }) => ({
        connector,
        status,
        changed: streams.filter(
          ({ written, deleted }: { written: number; deleted: number }) =>
            written + deleted > 0,
        ),
      }))
      .toSorted((a, b) => a.connector.localeCompare(b.connector)),
    [
      { connector: 'notes', status: 'succeeded', changed: [] },
      { connector: 'wallet', status: 'succeeded', changed: [] },
    ],
  );
  const text = await cli(
    after,
    'query',
    'notes',
    `SELECT t.content FROM attachments a
     JOIN attachment_text t ON t.ref = a.attachmentRef`,
    '--json',
  );
  assert.deepEqual(JSON.parse(text.stdout), [{ content: 'attached words' }]);
  const notes = JSON.parse((await cli(after, 'status', '--json')).stdout).find(
    ({ connector }: { connector: string }) => connector === 'notes',
  );
  const [attachment] = JSON.parse(
    (
      await cli(
        after,
        'query',
        'notes',
        'SELECT attachmentRef FROM attachments WHERE attachmentRef IS NOT NULL',
        '--json',
      )
    ).stdout,
  );
  assert.equal(
    await readFile(
      join(
        dirname(String(notes?.database)),
        'files',
        String(attachment?.attachmentRef),
      ),
      'utf8',
    ),
    'attached words',
  );
});

// Waits, until signal aborts, for status to show the connector's latest
// pass in the state given; resolves with what status says of the connector.
// A wait that gives up says what the background watch wrote to its log, or
// that launchd never started it.
async function reaches(
  mac: string,
  connector: string,
  state: 'succeeded' | 'failed',
  signal: AbortSignal,
): Promise<{ error: string | null }> {
  const log = join(
    mac,
    'Library/Application Support/Context Compiler/Imports/sync-watch.log',
  );
  return waitFor(
    async () => {
      const status = JSON.parse(
        (await cli(mac, 'status', '--json')).stdout,
      ).find((status: { connector: string }) => status.connector === connector);
      assert.equal(
        status?.state,
        state,
        `${connector} is not ${state}; ${existsSync(log) ? `the watch wrote:\n${readFileSync(log, 'utf8')}` : 'launchd never started the watch'}`,
      );
      return status;
    },
    { signal, interval: 100 },
  );
}

// Waits, until signal aborts, for the Safari import to hold this many visits
// of April 2026, which no fixture has.
async function holdsAprilVisits(
  mac: string,
  count: number,
  signal: AbortSignal,
): Promise<void> {
  await waitFor(
    async () =>
      assert.equal(
        JSON.parse(
          (
            await cli(
              mac,
              'query',
              'safari',
              "SELECT count(*) AS n FROM history_visits WHERE visitedAt LIKE '2026-04-%'",
              '--json',
            )
          ).stdout,
        )[0].n,
        count,
      ),
    { signal, interval: 100 },
  );
}

// The process launchd runs now for the background watch started on this
// Mac, if any. launchd knows the job by the name of its property list.
async function jobProcess(mac: string): Promise<number | undefined> {
  const [plist] = readdirSync(join(mac, 'Library/LaunchAgents'));
  if (plist === undefined) return undefined;
  const state = await Launchd.agents({ clock: globalThis })
    .service(plist.replace(/\.plist$/, ''))
    .state();
  return state.state === 'running' ? state.pid : undefined;
}

// A Mac at the same path on every run, for a test that starts a background
// watch. The job's label hashes the path of the store under it, and launchd
// keeps an enabled override for every label it was given, so a new path per
// run adds one each time (#4467). Each name gives its own path, so tests that
// run at once share none; a killed run's leftovers are cleared first.
async function fixedMac(
  name: string,
): Promise<AsyncDisposable & { path: string }> {
  // As long as a TemporaryFiles directory's name, for the store's socket.
  const path = join(homes, `ccwatch-${hash('sha256', name).slice(0, 6)}`);
  await rm(path, { recursive: true, force: true });
  await mkdir(path);
  return {
    path,
    [Symbol.asyncDispose]: () =>
      rm(path, { recursive: true, force: true, maxRetries: 5 }),
  };
}

test(
  'once a background watch is started, status names the node it runs under as the program to allow for a store that watch cannot open',
  { skip: process.getuid?.() === 0 },
  async (t) => {
    await using mac = await fixedMac(t.name);
    withCallHistory(mac.path);
    await cli(mac.path, 'setup', '--connector', 'call-history');
    using _withheld = withheld(
      join(mac.path, 'Library/Application Support/CallHistoryDB'),
    );
    // Another node than the one that asks for the status, as after a Node.js
    // upgrade: the same program at its own path.
    const node = join(mac.path, 'node');
    await cp(process.execPath, node, { mode: constants.COPYFILE_FICLONE });
    try {
      const start = await new Command(node, [entry, 'sync', 'watch', 'start'], {
        cwd: mac.path,
        env: { ...process.env, HOME: mac.path },
        clock: globalThis,
      }).run();

      assert.equal(start.exitCode, 0, start.stderr);
      const { error } = await reaches(
        mac.path,
        'call-history',
        'failed',
        t.signal,
      );
      assert.ok(
        error?.includes(`Turn on ${node} in System Settings`),
        String(error),
      );
    } finally {
      await cli(mac.path, 'sync', 'watch', 'stop');
    }
  },
);

test('a background watch whose process is killed comes back and loads what changed meanwhile', async (t) => {
  await using mac = await fixedMac(t.name);
  const history = await withSafari(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  try {
    await cli(mac.path, 'sync', 'watch', 'start');
    await reaches(mac.path, 'safari', 'succeeded', t.signal);
    const watching = await jobProcess(mac.path);
    assert.ok(watching !== undefined, 'launchd runs no process for the job');

    process.kill(watching, 'SIGKILL');
    visit(history, '2026-04-02T00:00:00Z');

    await holdsAprilVisits(mac.path, 1, t.signal);
  } finally {
    await cli(mac.path, 'sync', 'watch', 'stop');
  }
});

test('sync watch start with no connector set up loads the job, which waits for a setup', async (t) => {
  await using mac = await fixedMac(t.name);
  try {
    const start = await cli(mac.path, 'sync', 'watch', 'start');

    assert.equal(start.exitCode, 0, start.stderr);
    assert.equal(readdirSync(join(mac.path, 'Library/LaunchAgents')).length, 1);
  } finally {
    await cli(mac.path, 'sync', 'watch', 'stop');
  }
});

test('after sync watch stop a sync runs its own pass again, and nothing is left for launchd to start at login', async (t) => {
  await using mac = await fixedMac(t.name);
  await withSafari(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  try {
    await cli(mac.path, 'sync', 'watch', 'start');
    await reaches(mac.path, 'safari', 'succeeded', t.signal);
    const watched = await cli(mac.path, 'sync', '--json');

    const stopped = await cli(mac.path, 'sync', 'watch', 'stop');

    assert.equal(stopped.exitCode, 0, stopped.stderr);
    assert.deepEqual(lines(watched.stdout), [
      { connector: 'safari', status: 'watched' },
    ]);
    const synced = await cli(mac.path, 'sync', '--json');
    assert.deepEqual(
      lines(synced.stdout).map(({ connector, status }) => [connector, status]),
      [['safari', 'succeeded']],
    );
    assert.deepEqual(readdirSync(join(mac.path, 'Library/LaunchAgents')), []);
  } finally {
    await cli(mac.path, 'sync', 'watch', 'stop');
  }
});

test("a background watch started for one store keeps loading that store's changes after another store starts its own", async (t) => {
  await using mac = await fixedMac(t.name);
  await using other = await fixedMac(`${t.name} (other store)`);
  const history = await withSafari(mac.path);
  await withSafari(other.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  await cli(other.path, 'setup', '--connector', 'safari');
  try {
    await cli(mac.path, 'sync', 'watch', 'start');
    await reaches(mac.path, 'safari', 'succeeded', t.signal);

    const start = await cli(other.path, 'sync', 'watch', 'start');

    assert.equal(start.exitCode, 0, start.stderr);
    await reaches(other.path, 'safari', 'succeeded', t.signal);
    visit(history, '2026-04-03T00:00:00Z');
    await holdsAprilVisits(mac.path, 1, t.signal);
  } finally {
    await cli(mac.path, 'sync', 'watch', 'stop');
    await cli(other.path, 'sync', 'watch', 'stop');
  }
});

test('sync watch start loads every connector that is set up and then each change, with no process of a terminal', async (t) => {
  await using mac = await fixedMac(t.name);
  const history = await withSafari(mac.path);
  await withConnectors(mac.path);
  await cli(
    mac.path,
    'setup',
    '--connector',
    'safari',
    '--connector',
    'photos',
  );
  try {
    const start = await cli(mac.path, 'sync', 'watch', 'start');

    assert.equal(start.exitCode, 0, start.stderr);
    await reaches(mac.path, 'safari', 'succeeded', t.signal);
    await reaches(mac.path, 'photos', 'succeeded', t.signal);
    visit(history, '2026-04-04T00:00:00Z');
    await holdsAprilVisits(mac.path, 1, t.signal);
    assert.deepEqual(
      JSON.parse(
        (
          await cli(
            mac.path,
            'query',
            'photos',
            'SELECT id FROM photos ORDER BY id',
            '--json',
          )
        ).stdout,
      ),
      [{ id: 'p1' }, { id: 'p2' }],
    );
  } finally {
    await cli(mac.path, 'sync', 'watch', 'stop');
  }
});

test('a sync watch start, after a setup added a connector, keeps the watch, which loads the new connector too', async (t) => {
  await using mac = await fixedMac(t.name);
  const history = await withSafari(mac.path);
  await withConnectors(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  try {
    await cli(mac.path, 'sync', 'watch', 'start');
    await reaches(mac.path, 'safari', 'succeeded', t.signal);
    await cli(
      mac.path,
      'setup',
      '--connector',
      'safari',
      '--connector',
      'photos',
    );

    const again = await cli(mac.path, 'sync', 'watch', 'start');

    assert.equal(again.exitCode, 0, again.stderr);
    await reaches(mac.path, 'photos', 'succeeded', t.signal);
    visit(history, '2026-04-05T00:00:00Z');
    await holdsAprilVisits(mac.path, 1, t.signal);
  } finally {
    await cli(mac.path, 'sync', 'watch', 'stop');
  }
});

test('a second sync watch start with nothing changed keeps the watch launchd runs', async (t) => {
  await using mac = await fixedMac(t.name);
  await withSafari(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  try {
    await cli(mac.path, 'sync', 'watch', 'start');
    await reaches(mac.path, 'safari', 'succeeded', t.signal);
    const watching = await jobProcess(mac.path);
    assert.ok(watching !== undefined, 'launchd runs no process for the job');

    const again = await cli(mac.path, 'sync', 'watch', 'start');

    assert.equal(again.exitCode, 0, again.stderr);
    assert.equal(await jobProcess(mac.path), watching);
  } finally {
    await cli(mac.path, 'sync', 'watch', 'stop');
  }
});

test('sync watch restart ends the process of the watch and launchd runs a new one, as after the user gives its node access', async (t) => {
  await using mac = await fixedMac(t.name);
  const history = await withSafari(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  try {
    await cli(mac.path, 'sync', 'watch', 'start');
    await reaches(mac.path, 'safari', 'succeeded', t.signal);
    const watching = await jobProcess(mac.path);
    assert.ok(watching !== undefined, 'launchd runs no process for the job');

    const restarted = await cli(mac.path, 'sync', 'watch', 'restart');

    assert.equal(restarted.exitCode, 0, restarted.stderr);
    const now = await jobProcess(mac.path);
    assert.ok(now !== undefined && now !== watching, `pid ${now}`);
    visit(history, '2026-04-06T00:00:00Z');
    await holdsAprilVisits(mac.path, 1, t.signal);
  } finally {
    await cli(mac.path, 'sync', 'watch', 'stop');
  }
});

test('sync watch restart with no watch started fails, tells the user to run sync watch start, and starts nothing', async () => {
  await using mac = await new TemporaryFiles().directory('cli-e2e-', {
    parent: homes,
  });

  const restarted = await cli(mac.path, 'sync', 'watch', 'restart');

  assert.equal(restarted.exitCode, 1);
  assert.ok(
    restarted.stderr.includes('Run sync watch start.'),
    restarted.stderr,
  );
  assert.equal(existsSync(join(mac.path, 'Library/LaunchAgents')), false);
});

test('sync watch start gives the job only HOME, not a Google client in the environment', async (t) => {
  await using mac = await fixedMac(t.name);
  try {
    const start = await withGoogleEnvironment(
      mac.path,
      'sync',
      'watch',
      'start',
    );

    assert.equal(start.exitCode, 0, start.stderr);
    const [plist] = readdirSync(join(mac.path, 'Library/LaunchAgents'));
    const job = JSON.parse(
      spawnSync(
        '/usr/bin/plutil',
        [
          '-convert',
          'json',
          '-o',
          '-',
          join(mac.path, 'Library/LaunchAgents', String(plist)),
        ],
        { encoding: 'utf8' },
      ).stdout,
    );
    assert.deepEqual(job.EnvironmentVariables, { HOME: mac.path });
  } finally {
    await withGoogleEnvironment(mac.path, 'sync', 'watch', 'stop');
  }
});

test('a background watch runs under the node that started it, the one the user gives access to', async (t) => {
  await using mac = await fixedMac(t.name);
  await withSafari(mac.path);
  await cli(mac.path, 'setup', '--connector', 'safari');
  // Another node than the one this test runs under: the same program at its
  // own path.
  const node = join(mac.path, 'node');
  await cp(process.execPath, node, { mode: constants.COPYFILE_FICLONE });
  try {
    const start = await new Command(node, [entry, 'sync', 'watch', 'start'], {
      cwd: mac.path,
      env: { ...process.env, HOME: mac.path },
      clock: globalThis,
    }).run();
    await reaches(mac.path, 'safari', 'succeeded', t.signal);

    const watching = await jobProcess(mac.path);

    assert.ok(watching !== undefined, 'launchd runs no process for the job');
    const { stdout } = spawnSync(
      '/bin/ps',
      ['-o', 'comm=', '-p', String(watching)],
      { encoding: 'utf8' },
    );
    assert.equal(stdout.trim(), node);
    assert.equal(JSON.parse(start.stdout).node, node);
  } finally {
    await cli(mac.path, 'sync', 'watch', 'stop');
  }
});
