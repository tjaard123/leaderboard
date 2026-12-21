#!/usr/bin/env python3
"""Builds movies.json, the deck of well-known film series used by swipe mode.

Each series is listed with the film whose poster represents it. The script
looks each film up on IMDb's search endpoint and records its IMDb id and
poster URL. Run it again after editing SERIES:

    python3 scripts/build-catalog.py
"""
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

# (series name, representative film as IMDb titles it, that film's year)
SERIES = [
    ("Star Wars", "Star Wars: Episode IV - A New Hope", 1977),
    ("The Lord of the Rings", "The Lord of the Rings: The Fellowship of the Ring", 2001),
    ("The Hobbit", "The Hobbit: An Unexpected Journey", 2012),
    ("Harry Potter", "Harry Potter and the Sorcerer's Stone", 2001),
    ("Fantastic Beasts", "Fantastic Beasts and Where to Find Them", 2016),
    ("The Avengers", "The Avengers", 2012),
    ("Iron Man", "Iron Man", 2008),
    ("Captain America", "Captain America: The Winter Soldier", 2014),
    ("Thor", "Thor: Ragnarok", 2017),
    ("Guardians of the Galaxy", "Guardians of the Galaxy", 2014),
    ("Black Panther", "Black Panther", 2018),
    ("Spider-Man (Raimi)", "Spider-Man", 2002),
    ("Spider-Man (MCU)", "Spider-Man: No Way Home", 2021),
    ("Spider-Verse", "Spider-Man: Into the Spider-Verse", 2018),
    ("X-Men", "X-Men", 2000),
    ("Deadpool", "Deadpool", 2016),
    ("The Dark Knight Trilogy", "The Dark Knight", 2008),
    ("Batman (Burton)", "Batman", 1989),
    ("Superman", "Superman", 1978),
    ("Wonder Woman", "Wonder Woman", 2017),
    ("Joker", "Joker", 2019),
    ("James Bond", "Casino Royale", 2006),
    ("Indiana Jones", "Raiders of the Lost Ark", 1981),
    ("Jurassic Park", "Jurassic Park", 1993),
    ("Back to the Future", "Back to the Future", 1985),
    ("The Matrix", "The Matrix", 1999),
    ("Star Trek", "Star Trek", 2009),
    ("Alien", "Alien", 1979),
    ("Predator", "Predator", 1987),
    ("The Terminator", "The Terminator", 1984),
    ("RoboCop", "RoboCop", 1987),
    ("Blade Runner", "Blade Runner", 1982),
    ("Tron", "Tron", 1982),
    ("Mad Max", "Mad Max: Fury Road", 2015),
    ("Dune", "Dune", 2021),
    ("Avatar", "Avatar", 2009),
    ("Planet of the Apes", "Planet of the Apes", 1968),
    ("Men in Black", "Men in Black", 1997),
    ("Ghostbusters", "Ghostbusters", 1984),
    ("Gremlins", "Gremlins", 1984),
    ("The Godfather", "The Godfather", 1972),
    ("Rocky", "Rocky", 1976),
    ("Creed", "Creed", 2015),
    ("Rambo", "First Blood", 1982),
    ("The Karate Kid", "The Karate Kid", 1984),
    ("Top Gun", "Top Gun", 1986),
    ("Mission: Impossible", "Mission: Impossible", 1996),
    ("The Bourne Series", "The Bourne Identity", 2002),
    ("John Wick", "John Wick", 2014),
    ("Fast & Furious", "The Fast and the Furious", 2001),
    ("Die Hard", "Die Hard", 1988),
    ("Lethal Weapon", "Lethal Weapon", 1987),
    ("Bad Boys", "Bad Boys", 1995),
    ("Rush Hour", "Rush Hour", 1998),
    ("Beverly Hills Cop", "Beverly Hills Cop", 1984),
    ("Taken", "Taken", 2008),
    ("The Expendables", "The Expendables", 2010),
    ("Kingsman", "Kingsman: The Secret Service", 2014),
    ("Kill Bill", "Kill Bill: Vol. 1", 2003),
    ("Ocean's", "Ocean's Eleven", 2001),
    ("Now You See Me", "Now You See Me", 2013),
    ("Knives Out", "Knives Out", 2019),
    ("Sherlock Holmes", "Sherlock Holmes", 2009),
    ("National Treasure", "National Treasure", 2004),
    ("Pirates of the Caribbean", "Pirates of the Caribbean: The Curse of the Black Pearl", 2003),
    ("The Mummy", "The Mummy", 1999),
    ("Jumanji", "Jumanji", 1995),
    ("Gladiator", "Gladiator", 2000),
    ("Ip Man", "Ip Man", 2008),
    ("The Hunger Games", "The Hunger Games", 2012),
    ("Twilight", "Twilight", 2008),
    ("The Maze Runner", "The Maze Runner", 2014),
    ("Divergent", "Divergent", 2014),
    ("Percy Jackson", "Percy Jackson & the Olympians: The Lightning Thief", 2010),
    ("The Chronicles of Narnia", "The Chronicles of Narnia: The Lion, the Witch and the Wardrobe", 2005),
    ("Toy Story", "Toy Story", 1995),
    ("Shrek", "Shrek", 2001),
    ("Cars", "Cars", 2006),
    ("Finding Nemo", "Finding Nemo", 2003),
    ("The Incredibles", "The Incredibles", 2004),
    ("Monsters, Inc.", "Monsters, Inc.", 2001),
    ("Inside Out", "Inside Out", 2015),
    ("Frozen", "Frozen", 2013),
    ("Zootopia", "Zootopia", 2016),
    ("The Lion King", "The Lion King", 1994),
    ("Despicable Me", "Despicable Me", 2010),
    ("Ice Age", "Ice Age", 2002),
    ("Madagascar", "Madagascar", 2005),
    ("Kung Fu Panda", "Kung Fu Panda", 2008),
    ("How to Train Your Dragon", "How to Train Your Dragon", 2010),
    ("Hotel Transylvania", "Hotel Transylvania", 2012),
    ("The Lego Movie", "The Lego Movie", 2014),
    ("Paddington", "Paddington", 2014),
    ("Wallace & Gromit", "Wallace & Gromit: The Curse of the Were-Rabbit", 2005),
    ("Sonic the Hedgehog", "Sonic the Hedgehog", 2020),
    ("Spy Kids", "Spy Kids", 2001),
    ("Home Alone", "Home Alone", 1990),
    ("Night at the Museum", "Night at the Museum", 2006),
    ("Wicked", "Wicked", 2024),
    ("Mamma Mia!", "Mamma Mia!", 2008),
    ("Pitch Perfect", "Pitch Perfect", 2012),
    ("Austin Powers", "Austin Powers: International Man of Mystery", 1997),
    ("Meet the Parents", "Meet the Parents", 2000),
    ("The Hangover", "The Hangover", 2009),
    ("American Pie", "American Pie", 1999),
    ("Ace Ventura", "Ace Ventura: Pet Detective", 1994),
    ("Dumb and Dumber", "Dumb and Dumber", 1994),
    ("Police Academy", "Police Academy", 1984),
    ("Zombieland", "Zombieland", 2009),
    ("21 Jump Street", "21 Jump Street", 2012),
    ("Legally Blonde", "Legally Blonde", 2001),
    ("Bridget Jones", "Bridget Jones's Diary", 2001),
    ("The Princess Diaries", "The Princess Diaries", 2001),
    ("Before Trilogy", "Before Sunrise", 1995),
    ("Fifty Shades", "Fifty Shades of Grey", 2015),
    ("Jaws", "Jaws", 1975),
    ("Halloween", "Halloween", 1978),
    ("Scream", "Scream", 1996),
    ("A Nightmare on Elm Street", "A Nightmare on Elm Street", 1984),
    ("Friday the 13th", "Friday the 13th", 1980),
    ("Child's Play", "Child's Play", 1988),
    ("The Evil Dead", "The Evil Dead", 1981),
    ("Saw", "Saw", 2004),
    ("Final Destination", "Final Destination", 2000),
    ("The Conjuring", "The Conjuring", 2013),
    ("Insidious", "Insidious", 2010),
    ("Paranormal Activity", "Paranormal Activity", 2007),
    ("The Purge", "The Purge", 2013),
    ("A Quiet Place", "A Quiet Place", 2018),
    ("Resident Evil", "Resident Evil", 2002),
]

def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")

def search(query):
    q = urllib.parse.quote(query.lower())
    url = f"https://v3.sg.media-imdb.com/suggestion/x/{q}.json"
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "tier-list-catalog"})) as res:
        return json.load(res).get("d", [])

def norm(text):
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()

def find(film, year):
    for query in (f"{film} {year}", film):
        for r in search(query):
            if r.get("id", "").startswith("tt") and norm(r.get("l", "")) == norm(film) \
                    and r.get("y") == year and r.get("i"):
                return r
        time.sleep(0.2)
    return None

def main():
    out, missing = [], []
    for name, film, year in SERIES:
        r = find(film, year)
        if not r:
            missing.append(f"{name}: {film} ({year})")
            continue
        image = re.sub(r"\._V1_.*\.jpg$", "._V1_.jpg", r["i"]["imageUrl"])
        out.append({"id": slug(name), "title": name, "film": r["l"], "year": year,
                    "imdb": r["id"], "image": image})
        time.sleep(0.15)
    path = Path(__file__).resolve().parent.parent / "movies.json"
    path.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    print(f"wrote {len(out)} series to {path.name}")
    if missing:
        print("not found:\n  " + "\n  ".join(missing), file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    main()
