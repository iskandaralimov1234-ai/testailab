-- Выбор героев и линий. Первый бот в команде берёт нашего героя.
local S = require( GetScriptDirectory() .. "/settings" )

local PICK_GAP = 1.0
local nextPick = 3.0

local function IsSolo()
	return GetGameMode() == GAMEMODE_1V1MID or GetGameMode() == GAMEMODE_MO
end

local function IsTaken( hero )
	for _, team in ipairs( { TEAM_RADIANT, TEAM_DIRE } ) do
		for _, id in ipairs( GetTeamPlayers( team ) ) do
			if GetSelectedHeroName( id ) == hero then return true end
		end
	end
	return false
end

-- В режиме 1 на 1 оба игрока могут взять одного героя. Если игра не разрешит, после пяти попыток берём другого.
local tries = 0
local function ChooseHero()
	if not IsTaken( S.Hero ) then return S.Hero end
	if IsSolo() and tries < 5 then
		tries = tries + 1
		return S.Hero
	end
	local start = RandomInt( 1, #S.Allies )
	for i = 0, #S.Allies - 1 do
		local hero = S.Allies[( start + i - 1 ) % #S.Allies + 1]
		if not IsTaken( hero ) then return hero end
	end
end

function Think()
	if GameTime() < nextPick then return end
	for _, id in ipairs( GetTeamPlayers( GetTeam() ) ) do
		if IsPlayerBot( id ) and GetSelectedHeroName( id ) == "" and IsPlayerInHeroSelectionControl( id ) then
			local hero = ChooseHero()
			if hero ~= nil then SelectHero( id, hero ) end
			nextPick = GameTime() + PICK_GAP
			return
		end
	end
end

function UpdateLaneAssignments()
	local free = { LANE_TOP, LANE_TOP, LANE_BOT, LANE_BOT, LANE_MID }
	local lanes = {}
	local players = GetTeamPlayers( GetTeam() )
	local solo = IsSolo()

	for i = 1, 5 do
		if solo or ( players[i] ~= nil and GetSelectedHeroName( players[i] ) == S.Hero ) then
			lanes[i] = solo and LANE_MID or S.HeroLane
		end
	end
	if not solo then
		-- Убираем из свободных линию, которую занял наш герой.
		for i, lane in ipairs( free ) do
			if lane == S.HeroLane then table.remove( free, i ) break end
		end
		for i = 1, 5 do
			if lanes[i] == nil then lanes[i] = table.remove( free, 1 ) end
		end
	end
	return lanes
end
