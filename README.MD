## READ ME ##

In terminal to start:

open "/Users/terryj/Documents/VSCode/BlackJack practicer/index.html"

open index.html


## Multiplayer ##

Press Multiplayer (M), create a table, and send the invite link or code to up to 4 friends.

Choose chips and stakes when you create the table; the other rules come from the host's Settings. The table runs in the host's browser, so it closes when the host closes or refreshes the page. Invite links only work from the hosted page, not from a file opened on your computer.

app.js: solo game, strategy, rendering
table.js: the shared table (shoe, seats, turns, payouts), runs only for the host
multiplayer.js: lobby, connections, showing the shared table
img/: the table and the card shoe
sounds/: a card leaving the shoe, the dealer checking for blackjack
lib/peerjs.min.js: PeerJS 1.5.5, connects the browsers (MIT license)
