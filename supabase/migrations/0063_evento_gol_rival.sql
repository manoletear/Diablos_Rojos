-- Partidos en vivo (hallazgo #8). Gol del rival como evento, para que el
-- marcador salga del registro de eventos y no de botones sueltos. En su
-- propio archivo: un valor nuevo de enum no se usa en la misma transacción.
alter type tipo_evento_partido add value if not exists 'gol_rival';
