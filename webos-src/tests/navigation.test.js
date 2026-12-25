const test = require("node:test");
const assert = require("node:assert/strict");
const { nextIndex } = require("../navigation.js");

const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });
// Grelha do menu principal: Portal, Sair, TV ao vivo, Filmes, Listas, Séries, Catch Up, Favoritos.
const [PORTAL, EXIT, LIVE, MOVIES, PLAYLISTS, SERIES, CATCHUP, FAVORITES] = [0, 1, 2, 3, 4, 5, 6, 7];
const menu = [
  box(500, 10, 80, 38), box(850, 10, 60, 38),
  box(28, 100, 290, 330),
  box(330, 100, 290, 268), box(330, 380, 290, 50),
  box(632, 100, 290, 268), box(632, 380, 139, 50), box(783, 380, 139, 50)
];

test("moves across the main menu grid", () => {
  assert.equal(nextIndex(menu, LIVE, "right"), MOVIES);
  assert.equal(nextIndex(menu, MOVIES, "right"), SERIES);
  assert.equal(nextIndex(menu, MOVIES, "down"), PLAYLISTS);
  assert.equal(nextIndex(menu, PLAYLISTS, "right"), CATCHUP);
  assert.equal(nextIndex(menu, CATCHUP, "right"), FAVORITES);
  assert.equal(nextIndex(menu, FAVORITES, "up"), SERIES);
  assert.equal(nextIndex(menu, SERIES, "left"), MOVIES);
  assert.equal(nextIndex(menu, PLAYLISTS, "left"), LIVE);
});

test("reaches the toolbar and comes back", () => {
  assert.equal(nextIndex(menu, SERIES, "up"), EXIT);
  assert.equal(nextIndex(menu, LIVE, "up"), PORTAL);
  assert.equal(nextIndex(menu, EXIT, "down"), SERIES);
});

test("stays in place at the edges", () => {
  assert.equal(nextIndex(menu, LIVE, "left"), -1);
  assert.equal(nextIndex(menu, FAVORITES, "right"), -1);
  assert.equal(nextIndex(menu, PORTAL, "up"), -1);
});
