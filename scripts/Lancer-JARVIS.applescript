-- JARVIS : lance le serveur en arrière-plan (sans fenêtre Terminal), ouvre la page, et l'arrête à la fermeture de l'app.
-- Écritures ACTIVÉES (choix du 21 novembre 2026). Journal : ~/Library/Logs/JARVIS.log

property pageURL : "http://localhost:5173/"

on portOuvert(p)
	try
		do shell script "/usr/sbin/lsof -nP -iTCP:" & p & " -sTCP:LISTEN >/dev/null 2>&1"
		return true
	on error
		return false
	end try
end portOuvert

on trace(txt)
	try
		do shell script "echo \"[app] $(date +%H:%M:%S) " & txt & "\" >> \"$HOME/Library/Logs/JARVIS.log\""
	end try
end trace

-- Démarre le serveur s'il ne tourne pas, attend qu'interface ET pont répondent, ouvre la page.
on demarrer()
	trace("demarrage demande")
	-- Si le bridge (8787) tourne mais pas Vite (5173), c'est un zombie : tuer et relancer.
	if portOuvert(8787) and not portOuvert(5173) then
		trace("zombie detecte sur 8787 — nettoyage")
		try
			do shell script "( for p in 5173 8787; do /usr/sbin/lsof -ti tcp:$p -sTCP:LISTEN | /usr/bin/xargs /bin/kill 2>/dev/null; done; /usr/bin/pkill -f '[s]cripts/start.mjs' ) >/dev/null 2>&1 < /dev/null &"
		end try
		delay 1
	end if
	if not portOuvert(8787) then
		-- La liste entière est détachée ( ... ) : sinon son sous-shell garde le tube de l'app et l'app attend le serveur à jamais.
		do shell script "( cd \"$HOME/Documents/jarvis-cc\" && exec nohup /bin/zsh -lc 'exec npm start -- --writes' ) >> \"$HOME/Library/Logs/JARVIS.log\" 2>&1 < /dev/null &"
	end if
	repeat 80 times
		if portOuvert(5173) and portOuvert(8787) then exit repeat
		delay 0.5
	end repeat
	if portOuvert(5173) and portOuvert(8787) then
		trace("serveur pret, page ouverte")
		-- Toujours Google Chrome : le micro ne marche pas dans Opera (choix du 21 novembre 2026).
		try
			do shell script "/usr/bin/open -a 'Google Chrome' " & quoted form of pageURL
		on error
			trace("Google Chrome introuvable, ouverture dans le navigateur par defaut")
			open location pageURL
		end try
	else
		trace("ECHEC du demarrage")
		display alert "JARVIS n'a pas démarré" message "Voir ~/Library/Logs/JARVIS.log" as critical
	end if
end demarrer

on run
	demarrer()
end run

on reopen
	demarrer()
end reopen

on idle
	return 30
end idle

on quit
	trace("fermeture demandee")
	-- Arrêt détaché : la fermeture de l'app ne peut pas attendre un processus récalcitrant.
	try
		do shell script "( for p in 5173 8787; do /usr/sbin/lsof -ti tcp:$p -sTCP:LISTEN | /usr/bin/xargs /bin/kill 2>/dev/null; done; /usr/bin/pkill -f '[s]cripts/start.mjs' ) >/dev/null 2>&1 < /dev/null &"
	end try
	continue quit
end quit
