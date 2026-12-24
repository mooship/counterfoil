-- FTS5 took a vowel sign for the end of a word, which split words in Hindi, Thai and
-- other scripts. Marks now count as part of a word. A tokenizer cannot be changed, so
-- the index is made again from what it indexes. The triggers that keep it in step are on
-- other tables, and find it by its name.
DROP TABLE title_search;
CREATE VIRTUAL TABLE title_search USING fts5(
	names,
	alternative_names,
	reactions,
	tags,
	tokenize = "unicode61 remove_diacritics 2 categories 'L* N* Co M*'"
);
INSERT INTO title_search (rowid, names, alternative_names, reactions, tags)
SELECT row_number, names, alternative_names, reactions, tags FROM title_search_text;
