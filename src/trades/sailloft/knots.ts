// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sailmakers' knots for the 10x10 sails, four times as hard as the plain ones
 * (KNOT_GRADE in logic.ts). Only about one random pattern in 2000 is that
 * hard, too many tries to make one while the player waits, so these were
 * found ahead of time. Each is mirrored left to right and written as one
 * base-32 digit per row: the left half's five squares, the outermost as the
 * lowest bit. logic.test.ts checks them all.
 */
export const KNOTS: readonly string[] = [
  "m88aile539", "oeho123eq5", "hhkeccqog6", "op26orc6a4", "eco67isggm", "gijmdk9k3d", "ih7eh6i1p2", "c3qacafhjg", "e138kreahs", "mk8ase3mk8",
  "cg5ckg3s71", "ka9hfj45so", "p6lcgafo5i", "j9fdgp7ge2", "kh6dacjmb8", "ikam5k9ab3", "l9gkp5ck2e", "c74ufj8j2p", "s14es36a9p", "9gqqd97jhe",
  "38b36gpmg5", "i8hp3b97jc", "aq7ma8oi55", "ae5i9j6ae4", "qo2g666hse", "eeth1s3h6o", "c6scuq35hg", "kd46ehhom2", "a51b3a8kgf", "jkc111ad9c",
  "jd1u2fga8k", "4maj5pp7ic", "1medfjkob6", "7phh6633ak", "eg3i1t5gc7", "eoaisgk5k5", "c5qh543fpi", "p6hb9bei44", "9qhs1kkde2", "qjajkd1mia",
  "kh7k8faccq", "7ehicg3sdb", "5li8n9j1ek", "p4u917miu5", "q9if2m39ck", "477oso93oe", "6c3bsp44og", "1ke9qu943k", "m7mjbb64gp", "6966k81t3o",
  "qj26hd2c4p", "opq1hsc9kg", "ea4g8shqu6", "3mdhgib852", "3o16sq17se", "hc4e3pkbqo", "e9o3j9acho", "5a8ae7j4d1", "tp9k364os3", "qks8p6im6c",
  "k377aeag9e", "of65sqfegc", "p49aa778kc", "m8e8gh55k4", "di8bo65ccg", "guigakh7k6", "dsk92a3c86", "qqnc5iokj9", "kd3ba1egm4", "5f4jjc71gi",
  "2ampm1dso5", "2baggdkec6", "e9hjbcs8ii", "8q8m53p4qc", "a4kpa315e1", "diio1hdk8g", "edg9mhhiob", "4c8drj8mm9", "ejgs532cq4", "kd6o61di2g",
  "4619im22eq", "jgsg3e17k6", "97ieph1362", "3gie95b5kq", "b7m8o3c9qh", "k5q6i2ckfa", "bm3j5upcok", "6dkgaoi9ej", "jsk9p1m2id", "f5keekc2pe",
  "pgp1mei6e2", "bq4je8chcj", "oa1m3eih5i", "bcuhm5g2cd", "sgpemg75ie", "hd45jike8h", "bmso66o936", "71scc7kpi6", "87qs13332i", "6eq55goiga",
  "47o9t4noia", "jlaage9211", "8chg1rkeg8", "q47qhfpc49", "hsppm7c6oe", "54c1hse6hm", "7h6ctiicc2", "1ojd835so7", "s9m5oaka57", "a7sg7hsj47",
  "p22ehjs46m", "p3k7mo3l64", "96134kcuk3", "q6g9f76sa3", "67fh56oosj", "fkh1g6p9bi", "cthi8kf943", "kh1tpq6c5k", "6pekh7cg62", "cbj74oia9l",
  "ibh19a5m92", "ic6eo3qhog", "b1l3k43hg6", "suh123ejo9", "a3cjb1ksfa", "nbig5jo54c", "ddi5a85asm", "k24f5go1db", "kedja1i3ec", "gu1di6sk33",
  "3ij4m5pp74", "emccg6e6b1", "bugm6k98b3", "ta692iok99", "9fghdc32q6", "o5kjj5q98m", "q54eh2muio", "cs5iqsojc1", "kl72g1pcme", "kdg9uh56a3",
  "q2d858hmcb", "a16e4fj89h", "8jfc6391cm", "c5322e8i73", "1a9te98kk6", "56bkhqegb7", "gdh24q6cbc", "6kmoih32kd", "od6g5u6ooh", "kt9hadk3so",
  "ag9v116phm", "h1a9m2qqdj", "89mgkd9qom", "arhmcib4i4", "ediaa832s4", "8684dg7nha", "84k4aju1j7", "cl6oo53ip2", "gcqkjsep14", "cs22f5ajjc",
  "bk1dsa3cak", "6o3u4m91e9", "l9k3g22jfc", "kd8gcupiq5", "irp11goc6j", "p54dsg3c2m", "b546eo9ma6", "8jm98hsh67", "7c1l8jdb4i", "eigid38k7p",
  "1gevoqp6i4", "gusg7cb92m", "s75ggebh22", "7cj18o6m75", "eg4skdcj3i", "3c8pkk72e8", "45mhaubgi5", "j49r6o3ih2", "h8aenb1gmg", "9p7i4c6p6g",
  "e495739mm3", "h4dieahf3o", "6kth9bpcgh", "s38d3i5jms", "qvhh46fjaa", "amud3gaoi5", "5pek8h2t3a", "hidbqg73ec", "5h5ipk4uej", "di55qao1ee",
  "k69a9pm15j", "361r8q41tg", "4m9cshh3b3", "k2as3pk7pm", "gkpb47ac16", "ia9lm9jko1", "h3ekkm6jqo", "e1u1os265m", "ajgema4ddq", "pj6mh17ohe",
];
