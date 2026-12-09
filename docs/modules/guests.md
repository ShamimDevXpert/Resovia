# Guests & Chat

Route `/guests` · feature `guests` (Starter and up, hotel plans) · read `guests:read`, write `guests:write`.

## Screens

| Tab     | Route                  | What it does                                                                                                                                                          |
| ------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guests  | `/guests/guests`       | Every guest who booked here: stays, nights, spend, last stay, rating; filters (in house, upcoming, returning, VIP) and search.                                        |
| Profile | `/guests/profile/<id>` | Details (edit name, phone, email, nationality, address, message language, notes, VIP), stay history, reviews, messages sent, **Send message** (Communication Center). |
| Chat    | `/guests/chat`         | One conversation per booking, unread first; live via the property event feed (SSE). Copy the guest link.                                                              |
| Reviews | `/guests/reviews`      | Average, 1–5 breakdown, filters; reply and show or hide on the website.                                                                                               |

## Guest side (no sign-in)

- **Stay page** `/stay/<token>`: booking summary, hotel contacts, live chat with the desk, review link after check-in. The token (24 characters) is the key; it is in every confirmation message. Chat stays open until 14 days after check-out, at most 20 guest messages per 10 minutes.
- **Review page** `/review/<token>`: 1–5 stars and an optional comment, once per stay, open once the stay has started.
- Reviews show on the website only after staff publish them, with first name and initial.

`chat_messages` is insert-only (only the read markers change). Chat and review events share `property_events` with bookings; the booking calendar's stream skips them.
