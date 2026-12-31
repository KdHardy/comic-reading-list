# Sample lists

Real book lists for testing Phase 2 of Media Lists. They are **not** in the live database.

| File | Books |
| --- | --- |
| [nyt-best-books-21st-century.json](./nyt-best-books-21st-century.json) | 100, all ranked |
| [nyt-best-book-past-125-years.json](./nyt-best-book-past-125-years.json) | 25 finalists; only the top five are ranked, so the rest have no `rank` |

The New York Times pages can't be read automatically, so the books were copied from the pages in
each file's `copied_from`. Two misspelled author names were corrected, and series names were dropped
from titles.

*The Overstory* is on both lists, so adding both should give one item on two lists.
