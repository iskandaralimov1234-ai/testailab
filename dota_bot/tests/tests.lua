local M = dofile( TESTS_DIR .. "/mock.lua" )
local T = {}
local function eq( got, want, what ) if got ~= want then error( what .. ": ждали " .. tostring( want ) .. ", получили " .. tostring( got ), 2 ) end end
local function last( bot ) return bot.action and bot.action[1] end
local function enemy( t ) t.hero, t.team = true, 3 return M.NewUnit( t ) end
-- Подставные веса, чтобы проверять код для старой сети ( 27 входов ) и для сети, которая бьёт башню ( 35 ), какая бы ни стояла в боте.
local function weights( inputs, modes ) local w = {} for i = 1, inputs + 1 + 2 * modes do w[i] = 0 end return { inputs = inputs, hidden = 1, modes = modes, weights = w } end
local OLD, MATCH = weights( 27, 6 ), weights( 35, 7 )
local function duel( script ) return script.require( BOTS_DIR .. "/duel_brain" ) end
local function ability( bot, name, t ) local a = M.NewAbility( name, t ) table.insert( bot.abilities, a ) return a end

T["выбор героев: Sniper один, повторов нет, линия мид"] = function()
	M.Reset()
	M.human = 0
	local scripts = {}
	for team = 2, 3 do M.team = team scripts[team] = M.Load( "hero_selection" ) end
	for _ = 1, 200 do
		M.now = M.now + 0.2
		for team = 2, 3 do M.team = team scripts[team].Think() end
	end
	local seen, count = {}, 0
	for id, hero in pairs( M.taken ) do assert( not seen[hero], "повтор " .. hero ) seen[hero] = id count = count + 1 end
	eq( count, 9, "героев выбрано" )
	eq( seen["npc_dota_hero_sniper"], 1, "слот Sniper" )
	M.team = 2
	local lanes = scripts[2].UpdateLaneAssignments()
	eq( #lanes, 5, "линий" ) eq( lanes[2], 2, "линия Sniper" )
	M.mode = 21
	eq( scripts[2].UpdateLaneAssignments()[1], 2, "линия в 1 на 1" )
end

T["1 на 1: берёт Sniper, даже если он есть у соперника, но не зависает при отказе"] = function()
	local function Pick( refuse )
		M.Reset() M.mode = 21 M.taken[5] = "npc_dota_hero_sniper"
		local script = M.Load( "hero_selection" )
		local real = M.API.SelectHero
		if refuse then M.API.SelectHero = function( id, hero ) if hero ~= "npc_dota_hero_sniper" then real( id, hero ) end end end
		for _ = 1, 100 do M.now = M.now + 0.2 script.Think() end
		M.API.SelectHero = real
		return M.taken[0]
	end
	eq( Pick( false ), "npc_dota_hero_sniper", "зеркало" )
	local other = Pick( true ) assert( other ~= nil and other ~= "npc_dota_hero_sniper", "герой не выбран" )
end

T["отступление: уходит при низком здоровье и не возвращается раньше времени"] = function()
	local bot = M.Reset()
	local s = M.Load( "mode_retreat_sniper" )
	eq( s.GetDesire(), 0, "здоров" )
	bot.hp = 150 eq( s.GetDesire(), 0.95, "мало здоровья" )
	bot.hp = 400 eq( s.GetDesire(), 0.95, "ещё лечится" )
	s.OnStart() s.Think() eq( last( bot ), "Action_MoveToLocation", "идёт" )
	assert( bot.action[2].x < -6000, "идёт на базу" )
	bot.hp = 560 eq( s.GetDesire(), 0, "вылечился" )
	bot.hp = 300 enemy{} enemy{} eq( s.GetDesire(), 0.85, "врагов больше" )
	bot.hp = 0 eq( s.GetDesire(), 0, "мёртв" )
end

T["отступление сильнее линии в любом режиме"] = function()
	local bot = M.Reset()
	local lane, back = M.Load( "mode_laning_sniper" ), M.Load( "mode_retreat_sniper" )
	bot.hp = 100
	for _, mode in ipairs( { 1, 21, 11 } ) do M.mode = mode assert( back.GetDesire() > lane.GetDesire() ) end
end

T["линия: не стоит под башней и отходит от врага вплотную"] = function()
	local bot = M.Reset()
	local s = M.Load( "mode_laning_sniper" )
	local tower = M.NewUnit{ tower = true, team = 3, pos = { x = 200, y = 0 } }
	s.Think() eq( last( bot ), "Action_MoveToLocation", "от башни" ) assert( bot.action[2].x < bot.pos.x )
	tower.hp = 0 bot.action = nil M.now = M.now + 1
	enemy{ pos = { x = -300, y = 0 }, range = 150 }
	s.Think() eq( last( bot ), "Action_MoveToLocation", "от врага" ) assert( bot.action[2].x < bot.pos.x )
end

T["линия по правилам: добивает своего крипа, но здорового не трогает"] = function()
	M.brain = false
	local bot = M.Reset()
	local s = M.Load( "mode_laning_sniper" )
	local ally = M.NewUnit{ creep = true, team = 2, hp = 30, maxhp = 550, pos = { x = -200, y = 0 } }
	s.Think() eq( last( bot ), "Action_AttackUnit", "добивание" ) eq( bot.action[2], ally, "цель" )
	bot = M.Reset() s = M.Load( "mode_laning_sniper" )
	M.NewUnit{ creep = true, team = 2, hp = 500, maxhp = 550, pos = { x = -200, y = 0 } }
	s.Think() assert( last( bot ) ~= "Action_AttackUnit", "бьёт здорового" )
	M.brain = nil
end

T["ульта: добивает дальнего, не тратится на здорового и вблизи"] = function()
	local bot = M.Reset()
	ability( bot, "sniper_assassinate", { level = 1, damage = 320, range = 3000 } )
	local s = M.Load( "ability_item_usage_sniper" )
	local foe = enemy{ hp = 600, pos = { x = 1500, y = 0 } }
	s.AbilityUsageThink() eq( bot.action, nil, "здоровый враг" )
	foe.hp = 150 s.AbilityUsageThink() eq( last( bot ), "Action_UseAbilityOnEntity", "слабый враг" ) eq( bot.action[3], foe, "цель" )
	bot.action = nil enemy{ hp = 600, pos = { x = -300, y = 0 } }
	s.AbilityUsageThink() eq( bot.action, nil, "враг рядом" )
end

T["шрапнель: в слабого врага, без повтора в то же место"] = function()
	local bot = M.Reset()
	ability( bot, "sniper_shrapnel", { level = 2 } )
	local s = M.Load( "ability_item_usage_sniper" )
	enemy{ hp = 200, maxhp = 600, pos = { x = 500, y = 0 } }
	s.AbilityUsageThink() eq( last( bot ), "Action_UseAbilityOnLocation", "бросок" )
	bot.action = nil M.now = M.now + 3 s.AbilityUsageThink() eq( bot.action, nil, "повтор" )
	M.now = M.now + 9 s.AbilityUsageThink() eq( last( bot ), "Action_UseAbilityOnLocation", "снова" )
end

T["Take Aim и граната"] = function()
	local bot = M.Reset()
	ability( bot, "sniper_take_aim", { level = 1 } )
	local s = M.Load( "ability_item_usage_sniper" )
	bot.target = enemy{ pos = { x = 0, y = 0 } }
	s.AbilityUsageThink() eq( last( bot ), "Action_UseAbility", "Take Aim" )
	ability( bot, "sniper_concussive_grenade", { level = 1, range = 600 } )
	bot.target.pos = { x = -300, y = 0 }
	s.AbilityUsageThink() eq( last( bot ), "Action_UseAbilityOnLocation", "граната" )
end

T["прокачка: все очки до 25 уровня уходят, ульта на 6"] = function()
	local bot = M.Reset()
	for _, n in ipairs{ "sniper_shrapnel", "sniper_headshot", "sniper_take_aim" } do ability( bot, n ) end
	ability( bot, "sniper_assassinate", { max = 3 } )
	for i, lvl in ipairs{ 10, 15, 20, 25 } do ability( bot, "talent_" .. i, { talent = true, max = 1, minHero = lvl } ) end
	local s = M.Load( "ability_item_usage_sniper" )
	bot.points = 0
	for level = 1, 25 do
		bot.level = level
		if level <= 16 or level == 18 or level == 20 or level == 25 then bot.points = bot.points + 1 end
		for _ = 1, 5 do M.now = M.now + 0.6 s.AbilityLevelUpThink() end
		if level == 6 then eq( M.log[#M.log], "sniper_assassinate", "шестой уровень" ) end
	end
	eq( bot.points, 0, "осталось очков" ) eq( #M.log, 19, "прокачано" )
end

T["магазин: собирает по частям, тайный магазин через курьера, плохой предмет пропускает"] = function()
	local bot = M.Reset()
	bot.items = { "item_tpscroll" }
	M.banned = "item_satanic"
	local s, c = M.Load( "item_purchase_sniper" ), M.Load( "ability_item_usage_sniper" )
	bot.gold = 100 for _ = 1, 20 do M.now = M.now + 1 s.ItemPurchaseThink() end
	eq( #M.log, 1, "куплено на 100 золота" ) eq( M.log[1], "item_tango", "первый предмет" )
	bot.gold = 1e6
	for _ = 1, 60 do M.now = M.now + 1 s.ItemPurchaseThink() end
	eq( bot.sniperSecretItem, "item_hyperstone", "ждёт тайный магазин" )
	c.CourierUsageThink() eq( M.log[#M.log], "COURIER_ACTION_SECRET_SHOP", "курьер летит" )
	M.courier.shopDistance, M.courierState = 0, "COURIER_STATE_IDLE"
	for _ = 1, 10 do M.now = M.now + 1 s.ItemPurchaseThink() end
	eq( bot.sniperSecretItem, nil, "купил" )
	bot.courierValue = 2000 M.now = M.now + 5 c.CourierUsageThink()
	eq( M.log[#M.log], "COURIER_ACTION_TRANSFER_ITEMS", "везёт" )
	local n = {} for _, item in ipairs( M.log ) do n[item] = ( n[item] or 0 ) + 1 end
	for _, one in ipairs{ "item_boots", "item_ogre_axe", "item_mithril_hammer", "item_hyperstone", "item_recipe_mjollnir" } do eq( n[one], 1, one ) end
	eq( n.item_branches, 2, "ветки" ) eq( n.item_satanic, nil, "сатаник" )
end

T["магазин: после перезагрузки не покупает заново"] = function()
	local bot = M.Reset()
	bot.items, bot.gold = { "item_tpscroll", "item_dragon_lance" }, 100
	M.Load( "item_purchase_sniper" ).ItemPurchaseThink()
	eq( M.log[1], "item_mithril_hammer", "следующий предмет" )
end

T["магазин: продаёт старое после BKB"] = function()
	local bot = M.Reset()
	bot.items = { "item_tpscroll", "item_wraith_band" }
	local s = M.Load( "item_purchase_sniper" )
	bot.gold = 1e6
	for _ = 1, 60 do M.now = M.now + 1 s.ItemPurchaseThink() end
	eq( bot:FindItemSlot( "item_wraith_band" ), 1, "вдали от базы не продаёт" )
	bot.pos = { x = -6600, y = -6300, z = 0 } M.now = M.now + 1 s.ItemPurchaseThink()
	eq( bot:FindItemSlot( "item_wraith_band" ), -1, "на базе продал" )
end

-- Упрощённая линия: волны крипов дерутся, выстрел летит, прерванный замах не засчитывается.
local function Lane( seed, waves, script )
	math.randomseed( seed )
	local bot = M.Reset()
	local s = script and M.Load( "mode_laning_sniper" )
	local dt, hits, denies, total, shots, wind, ready = 1 / 30, 0, 0, 0, {}, nil, 0
	for wave = 1, waves do
		local creeps = {}
		for i = 1, 4 do for team = 2, 3 do
			local c = M.NewUnit{ creep = true, team = team, dmg = 19 + math.random( 0, 4 ), pos = { x = ( team == 3 and 60 or -60 ) + math.random( -30, 30 ), y = i * 70 - 175, z = 0 } }
			c.next = M.now + 1 + math.random() creeps[#creeps + 1] = c
		end end
		total = total + 4
		local finish = M.now + 60
		while M.now < finish do
			M.now = M.now + dt
			for _, c in ipairs( creeps ) do if c.hp > 0 then
				if not c.target or c.target.hp <= 0 then
					local options = {}
					for _, o in ipairs( creeps ) do if o.team ~= c.team and o.hp > 0 then options[#options + 1] = o end end
					c.target = options[1] and options[math.random( #options )] or nil
				end
				if c.target and M.now >= c.next then c.next = M.now + 1 c.lastAttack = M.now + 90 c.target.hp = c.target.hp - c.dmg * 0.9 end
			end end
			if s then s.Think() else
				-- Для сравнения: просто бьёт ближайшего крипа.
				local near = bot:GetNearbyLaneCreeps( 550, true )[1]
				if near and not wind then bot:Action_AttackUnit( near, true ) end
			end
			local a = bot.action
			if a and a.fresh then
				a.fresh = false wind = nil
				if a[1] == "Action_AttackUnit" then wind = { target = a[2] } end
			end
			if a and a[1] == "Action_MoveToLocation" then
				local d = M.dist( bot.pos, a[2] )
				local k = math.min( 1, 285 * dt / math.max( d, 1 ) )
				bot.pos = { x = bot.pos.x + ( a[2].x - bot.pos.x ) * k, y = bot.pos.y + ( a[2].y - bot.pos.y ) * k, z = 0 }
			end
			if wind then
				if wind.target.hp <= 0 then wind, bot.action = nil, nil
				elseif not wind.at then if M.now >= ready then wind.at = M.now + 0.17 end
				elseif M.now >= wind.at then
					shots[#shots + 1] = { target = wind.target, at = M.now + M.dist( bot.pos, wind.target.pos ) / 3000 }
					ready, bot.lastAttack, wind, bot.action = M.now + 1.53, M.now + 90, nil, nil
				end
			end
			for i = #shots, 1, -1 do if M.now >= shots[i].at then
				local t = table.remove( shots, i ).target
				if t.hp > 0 then
					t.hp = t.hp - ( 45 + math.random( -3, 3 ) ) * 0.9
					if t.hp <= 0 then if t.team == 3 then hits = hits + 1 else denies = denies + 1 end end
				end
			end end
		end
		for _, c in ipairs( creeps ) do c.hp = 0 end
		M.units = { M.bot, M.courier }
	end
	return hits, total, denies
end

T["сеть в Lua отвечает так же, как при обучении"] = function()
	M.Reset()
	local brain = M.Load( "mode_laning_sniper" ).require( BOTS_DIR .. "/brain" )
	for i, sample in ipairs( dofile( TESTS_DIR .. "/brain_samples.lua" ) ) do
		eq( brain.Forward( sample.rows ) or 0, sample.answer, "пример " .. i )
	end
end

T["сеть движения в Lua отвечает так же, как при обучении"] = function()
	M.Reset()
	local brain = M.Load( "mode_laning_sniper" ).require( BOTS_DIR .. "/duel_brain" )
	for i, sample in ipairs( dofile( TESTS_DIR .. "/duel_samples.lua" ) ) do
		eq( brain.Forward( sample.input ), sample.answer, "пример " .. i )
	end
end

T["старая сеть движения видит то же, что и в обучении"] = function()
	M.weights = OLD
	local bot = M.Reset()
	bot.pos = { x = -6619 + 2000, y = -6336, z = 0 }
	local brain = M.Load( "mode_laning_sniper" ).require( BOTS_DIR .. "/duel_brain" )
	local ally = M.NewUnit{ creep = true, team = 2, pos = { x = bot.pos.x + 300, y = bot.pos.y } }
	local foeCreep = M.NewUnit{ creep = true, team = 3, hp = 60, maxhp = 550, pos = { x = bot.pos.x + 400, y = bot.pos.y } }
	local hero = enemy{ hp = 300, maxhp = 600, range = 600, dmg = 50, speed = 340, velocity = { x = -200, y = 0 }, pos = { x = bot.pos.x + 800, y = bot.pos.y } }
	bot.speed, bot.mana, bot.modifier = 240, 150, "modifier_sniper_shrapnel_slow"
	ability( bot, "sniper_shrapnel", { level = 2, charges = 2 } )
	ability( bot, "sniper_assassinate", { level = 1, damage = 300, range = 3000 } )
	M.NewUnit{ tower = true, team = 3, pos = { x = bot.pos.x + 1200, y = bot.pos.y } }
	local f, target = brain.Sense( bot, { foeCreep }, { ally } )
	local want = { 1, 0.5, 1, 0.8, -0.25, -0.2, 300 / ( 45 * 0.75 ) / 10, 600 / ( 50 * 0.75 ) / 10, -0.3, 1.2, 1.5, 0.2, 0.2, 0.2, 0, -0.15, 0, 0.8, 0.5, 1,
		2 / 3, 1, 0.5, 1, 0, 300 * 0.75 / 300 / 2, 0.5 }
	eq( target, hero, "соперник" ) eq( #f, 27, "входов" )
	for i, v in ipairs( want ) do assert( math.abs( f[i] - v ) < 1e-6, "вход " .. i .. ": " .. f[i] .. " вместо " .. v ) end
end

T["сеть применяет способности, а правила ей не мешают"] = function()
	local bot = M.Reset()
	local script = M.Load( "mode_laning_sniper" )
	local brain = script.require( BOTS_DIR .. "/duel_brain" )
	local ally = M.NewUnit{ creep = true, team = 2, pos = { x = -100, y = 0 } }
	local foe = enemy{ hp = 200, maxhp = 600, pos = { x = 700, y = 0 } }
	ability( bot, "sniper_shrapnel", { level = 1, charges = 3 } )
	ability( bot, "sniper_assassinate", { level = 1, damage = 300, range = 3000 } )
	brain.Forward = function() return 4 end
	script.Think() eq( last( bot ), "Action_UseAbilityOnLocation", "шрапнель" )
	local f = brain.Sense( bot, {}, { ally } )
	eq( f[21], 0, "повтор сразу" ) assert( f[25] > 0.9, "враг не под шрапнелью" )
	-- Приказ нельзя сбить движением, а правила в это время молчат.
	brain.Forward = function() return 0 end
	bot.action = nil M.now = M.now + 0.1 script.Think() eq( bot.action, nil, "сбит приказ" )
	local rules = M.Load( "ability_item_usage_sniper" )
	rules.AbilityUsageThink() eq( bot.action, nil, "правила вмешались" )
	brain.Forward = function() return 5 end
	M.now = M.now + 0.4 script.Think() eq( last( bot ), "Action_UseAbilityOnEntity", "ульта" ) eq( bot.action[3], foe, "цель ульты" )
	-- Сеть больше не решает: правила снова работают.
	bot.action = nil M.now = M.now + 5 rules.AbilityUsageThink() eq( last( bot ), "Action_UseAbilityOnEntity", "правила" )
end

T["старая сеть движения: под башню не лезет, шаги понятны игре"] = function()
	M.weights = OLD
	local bot = M.Reset()
	local s = M.Load( "mode_laning_sniper" )
	duel( s ).Forward = function() return 2 end
	M.NewUnit{ creep = true, team = 3, pos = { x = 0, y = 0 } }
	M.NewUnit{ creep = true, team = 2, pos = { x = -100, y = 0 } }
	enemy{ pos = { x = 300, y = 0 }, range = 600 }
	for _ = 1, 300 do M.now = M.now + 1 / 30 s.Think() end
	M.NewUnit{ tower = true, team = 3, pos = { x = bot.pos.x + 600, y = 0 } }
	M.now = M.now + 3 s.Think()
	eq( last( bot ), "Action_MoveToLocation", "отход" ) assert( bot.action[2].x < bot.pos.x )
end

-- Мид с двумя первыми башнями. Бот за Radiant, чужая башня в 500 от него.
local function Mid()
	M.weights = MATCH
	local bot = M.Reset()
	bot.pos = { x = 0, y = 0, z = 0 }
	return bot, M.NewUnit{ tower = true, mid = true, team = 3, player = 5, hp = 900, maxhp = 1800, pos = { x = 500, y = 0 } },
		M.NewUnit{ tower = true, mid = true, team = 2, hp = 1350, maxhp = 1800, pos = { x = -1400, y = 0 } }
end

T["башня: сеть видит её здоровье, смерти, время и крипов"] = function()
	local bot, theirs, ours = Mid()
	local brain = duel( M.Load( "mode_laning_sniper" ) )
	local foe = enemy{ player = 5, pos = { x = 800, y = 0 } }
	M.deaths[5], M.deaths[0], M.now, bot.mana = 1, 0, 150, 75
	for i = 1, 3 do M.NewUnit{ creep = true, team = 2, pos = { x = 300 + i * 20, y = 0 } } end
	M.NewUnit{ creep = true, team = 3, pos = { x = -1200, y = 0 } }
	M.NewUnit{ creep = true, team = 3, pos = { x = 5000, y = 0 } } -- другая линия
	local function See( want )
		local f = brain.Sense( bot, bot:GetNearbyLaneCreeps( 1200, true ), bot:GetNearbyLaneCreeps( 1200, false ) )
		eq( #f, 35, "входов" )
		for i, v in pairs( want ) do assert( math.abs( f[i] - v ) < 1e-6, "вход " .. i .. ": " .. f[i] .. " вместо " .. v ) end
	end
	See{ [23] = 1, [28] = 0.25, [29] = 0.5, [30] = 0.75, [31] = 1, [32] = 0, [33] = 0.25, [34] = 0.6, [35] = 0.2 }
	-- Башня ушла в туман: помним последнее. Соперник тоже не виден, но его смерти не забыты. Больше одной смерти и 10 минут сеть не знает.
	theirs.hidden, theirs.hp, foe.pos, M.deaths[5], M.deaths[0], M.now = true, 100, { x = 9000, y = 0 }, 3, 2, 5000
	See{ [23] = 0, [29] = 0.5, [31] = 1, [32] = 1, [33] = 1 }
	theirs.hidden, theirs.glyph = false, true See{ [23] = 0, [29] = 100 / 1800 }
	theirs.glyph, bot.pos = false, { x = -60, y = 0, z = 0 } See{ [23] = 0 }
	theirs.hp = 0 See{ [23] = 0, [29] = 0, [34] = 0 }
end

T["башня: имена констант в игре могут отличаться"] = function()
	local bot = Mid()
	M.NewUnit{ creep = true, team = 2, pos = { x = 300, y = 0 } }
	M.missing = { TOWER_MID_1 = true, UNIT_LIST_ALLIED_CREEPS = true, UNIT_LIST_ENEMY_CREEPS = true }
	local f = duel( M.Load( "mode_laning_sniper" ) ).Sense( bot, {}, bot:GetNearbyLaneCreeps( 1200, false ) )
	eq( f[23], 1, "башня" ) assert( math.abs( f[34] - 0.2 ) < 1e-6, "крипы у башни" )
end

T["башня: бьёт, когда сеть решила, и правила его не уводят"] = function()
	local bot, theirs = Mid()
	local script = M.Load( "mode_laning_sniper" )
	local brain, retreat = duel( script ), M.Load( "mode_retreat_sniper" )
	brain.Forward = function() return 6 end
	-- Крипов рядом нет, но между башнями сеть решает и без них.
	script.Think() eq( last( bot ), "Action_AttackUnit", "выстрел" ) eq( bot.action[2], theirs, "цель" )
	-- Замах не сбивается, перезарядку стоит на месте, потом стреляет снова.
	bot.action = nil M.now = M.now + 0.1 script.Think() eq( bot.action, nil, "сбит замах" )
	bot.lastAttack = M.now + 90 M.now = M.now + 0.3 script.Think() eq( bot.action, nil, "перезарядка" )
	M.now = M.now + 1.5 script.Think() eq( last( bot ), "Action_AttackUnit", "второй выстрел" )
	-- Выстрел башни не прогоняет, пока решает сеть; мало здоровья прогоняет всегда.
	bot.hurtByTower, bot.hp = true, 300 eq( retreat.GetDesire(), 0, "терпит" )
	bot.hp = 100 eq( retreat.GetDesire(), 0.95, "мало здоровья" )
	bot.hp = 450 for _ = 1, 3 do retreat.GetDesire() end
	bot.hp = 600 retreat.GetDesire() bot.hp = 300 M.now = M.now + 5 eq( retreat.GetDesire(), 0.9, "сеть молчит, правило работает" )
	-- Башня стала неуязвимой: не бьёт и не идёт к ней.
	bot.action, theirs.glyph = nil, true M.now = M.now + 3 script.Think() eq( bot.action, nil, "глиф" )
	-- Сеть велит отойти: отходит.
	brain.Forward = function() return 0 end M.now = M.now + 1 script.Think()
	eq( last( bot ), "Action_MoveToLocation", "отход" ) assert( bot.action[2].x < bot.pos.x )
end

T["башня: далеко от мида сеть молчит, недоступное не выбирает"] = function()
	local bot = Mid()
	local script = M.Load( "mode_laning_sniper" )
	local brain = duel( script )
	bot.pos = { x = -6000, y = -6000, z = 0 }
	brain.Forward = function() error( "сеть не должна решать" ) end
	script.Think() eq( last( bot ), "Action_MoveToLocation", "идёт на линию" )
	local w = weights( 35, 7 ) w.weights[36 + 2 * 7] = 9 -- больше всего хочет бить башню
	M.weights = w
	local free, f = duel( M.Load( "mode_laning_sniper" ) ), {}
	for i = 1, 35 do f[i] = 0 end
	eq( free.Forward( f ), 0, "башня недоступна" ) f[23] = 1 eq( free.Forward( f ), 6, "башня доступна" )
end

T["симуляция линии: сеть лучше правил, правила лучше автоудара"] = function()
	local function Run( script, brain )
		M.brain, M.duel = brain, false
		local h, t, d = 0, 0, 0
		for seed = 1, 12 do local a, b, c = Lane( seed, 5, script ) h, t, d = h + a, t + b, d + c end
		M.brain, M.duel = nil, nil
		return h / t, d / t
	end
	local net, netDeny = Run( true, true )
	local rules, rulesDeny = Run( true, false )
	local auto = Run( false )
	print( ( "   сеть: %.0f%%, своих %.0f%%; правила: %.0f%%, своих %.0f%%; автоудар: %.0f%%" ):format( 100 * net, 100 * netDeny, 100 * rules, 100 * rulesDeny, 100 * auto ) )
	assert( net > rules + 0.1 and rules > auto * 3, "порядок нарушен" )
end

local names, failed = {}, 0
for name in pairs( T ) do names[#names + 1] = name end
table.sort( names )
for _, name in ipairs( names ) do
	M.brain, M.duel, M.weights, M.missing = nil, nil, nil, nil
	local ok, err = xpcall( T[name], debug.traceback )
	print( ( ok and "OK    " or "ОШИБКА " ) .. name )
	if not ok then failed = failed + 1 print( err ) end
end
print( ( "%d тестов, ошибок: %d" ):format( #names, failed ) )
return failed
