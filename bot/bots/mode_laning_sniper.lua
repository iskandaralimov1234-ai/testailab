-- Стадия линии: добить крипа, не дать добить своего, достать врага, держать дистанцию.
local S = require( GetScriptDirectory() .. "/settings" )
local U = require( GetScriptDirectory() .. "/util" )
local Brain = S.UseBrain and require( GetScriptDirectory() .. "/brain" ) or nil
local DuelBrain = S.UseBrain and S.UseDuelBrain and require( GetScriptDirectory() .. "/duel_brain" ) or nil

local bot = GetBot()

local TOWER_RANGE = 900
local swingTarget = nil
local swingStart = 0
local swingEnd = 0
local nextMove = 0

function GetDesire()
	if not bot:IsAlive() then return BOT_MODE_DESIRE_NONE end
	if GetGameMode() == GAMEMODE_1V1MID or GetGameMode() == GAMEMODE_MO then return 0.7 end
	local time = DotaTime()
	if time < 10 then return 0.27 end
	if time < S.LaningEndTime and bot:GetLevel() < 10 then return 0.45 end
	return BOT_MODE_DESIRE_VERYLOW
end

function OnStart()
	swingTarget = nil
	nextMove = 0
end

function OnEnd()
	swingTarget = nil
end

-- Начатый выстрел нельзя прерывать, иначе анимация сбросится и урона не будет.
local function IsSwinging()
	if swingTarget == nil then return false end
	if GameTime() > swingEnd or not U.CanAttack( swingTarget ) or bot:GetLastAttackTime() >= swingStart then
		swingTarget = nil
		return false
	end
	return true
end

local function Attack( target )
	swingTarget = target
	swingStart = GameTime()
	swingEnd = swingStart + U.AttackCooldown( bot ) + bot:GetAttackPoint() + 0.5 -- запас на разворот
	nextMove = 0
	bot:SetTarget( target )
	bot:Action_AttackUnit( target, true )
end

local function MoveTo( location )
	if GameTime() < nextMove or GetUnitToLocationDistance( bot, location ) < 80 then return end
	nextMove = GameTime() + 0.25
	bot:Action_MoveToLocation( location )
end

-- Ищет крипа, которого убьёт наш выстрел. Второе значение: крип, который скоро станет таким.
local function FindKillable( creeps, attackers )
	local reload = bot:GetSecondsPerAttack()
	local damage = bot:GetAttackDamage() - bot:GetBaseDamageVariance()
	local best, bestHealth, soon = nil, math.huge, nil
	for _, creep in ipairs( creeps ) do
		if U.CanAttack( creep ) then
			local real = creep:GetActualIncomingDamage( damage, DAMAGE_TYPE_PHYSICAL )
			local flight = U.TimeToHit( bot, creep )
			local health = creep:GetHealth() - U.CreepDamageSoon( creep, attackers, flight )
			if health > 0 and health <= real then
				if health < bestHealth then best, bestHealth = creep, health end
			elseif health > 0 and soon == nil
				and health - U.CreepDamageSoon( creep, attackers, reload ) <= real then
				soon = creep
			end
		end
	end
	return best, soon
end

local function InRange( unit, extra )
	return GetUnitToUnitDistance( bot, unit ) <= bot:GetAttackRange() + ( extra or 0 )
end

-- Рядом ли первая башня мида, своя или чужая: дальше сеть линию не знает, туда бота ведут правила.
local function OnLane()
	for _, team in ipairs( { GetTeam(), GetOpposingTeam() } ) do
		local tower = U.MidTower( team )
		if tower ~= nil and GetUnitToUnitDistance( bot, tower ) < 1600 then return true end
	end
	return false
end

-- Движение и дуэль решает сеть. Возвращает true, если действие выбрано.
local nextDuel, castUntil, mode, foe = 0, 0, 1, nil
local function DuelThink( here, home, enemyCreeps, allyCreeps )
	-- Сеть училась только на миде и только рядом с крипами. Та, что бьёт башню, решает и без крипов, но между первыми башнями.
	if DuelBrain == nil or bot:GetAssignedLane() ~= LANE_MID then return false end
	if #enemyCreeps + #allyCreeps == 0 and not ( DuelBrain.Towers and OnLane() ) then return false end
	bot.duelTime = GameTime() -- пока дуэлью управляет сеть, правила способностей молчат
	bot.duelTowers = DuelBrain.Towers -- и правило «ударила башня, уходи» тоже
	if IsSwinging() or GameTime() < castUntil then return true end

	if GameTime() >= nextDuel then
		nextDuel = GameTime() + 0.2
		local senses
		senses, foe = DuelBrain.Sense( bot, enemyCreeps, allyCreeps )
		mode = DuelBrain.Forward( senses )
		if mode == 4 or mode == 5 then
			local cast = DuelBrain.Cast( bot, mode, foe )
			mode = 1
			if cast then
				castUntil = GameTime() + 0.3 -- дать герою начать, не сбить приказ движением
				return true
			end
		end
	end

	local ready = U.AttackCooldown( bot ) <= 0
	if mode == 6 then -- стоит и бьёт башню
		local tower = DuelBrain.Tower( bot )
		if ready and tower ~= nil then Attack( tower ) end
		return true
	end
	if mode == 3 and U.CanAttack( foe ) then
		if InRange( foe ) then
			if ready then Attack( foe ) end
			return true
		end
	elseif mode ~= 0 and ready then
		local target = Brain.Choose( bot, enemyCreeps, allyCreeps, S.DenyCreeps )
		if target ~= nil then
			Attack( target )
			return true
		end
	end
	if mode == 0 then
		MoveTo( U.Towards( here, home, 300 ) )
	elseif mode == 2 or mode == 3 then
		MoveTo( U.Towards( here, U.EnemyFountain(), 300 ) )
	end
	return true
end

function Think()
	if not bot:IsAlive() or U.IsBusy( bot ) then return end

	local home = U.Fountain()
	local here = bot:GetLocation()
	local heroes = U.Heroes( bot, 1400, true )
	local towers = bot:GetNearbyTowers( 1400, true ) or {}
	local tower = towers[1]

	local enemyCreeps = bot:GetNearbyLaneCreeps( 1200, true ) or {}
	local allyCreeps = bot:GetNearbyLaneCreeps( 1200, false ) or {}

	-- 1. Безопасность: не стоим под вражеской башней и не подпускаем врага вплотную.
	-- Сеть, которая училась бить башню, решает сама, когда к ней подойти.
	local dueled = DuelBrain ~= nil and DuelBrain.Towers
	if dueled and DuelThink( here, home, enemyCreeps, allyCreeps ) then return end
	if U.IsValid( tower ) and GetUnitToUnitDistance( bot, tower ) < TOWER_RANGE then
		swingTarget = nil
		return MoveTo( U.Towards( here, home, 500 ) )
	end
	if not dueled and DuelThink( here, home, enemyCreeps, allyCreeps ) then return end
	local closest = heroes[1]
	if closest ~= nil and GetUnitToUnitDistance( bot, closest ) < math.min( closest:GetAttackRange() + 150, 450 )
		and U.HP( bot ) < U.HP( closest ) + 0.2 then
		swingTarget = nil
		return MoveTo( U.Towards( here, home, 400 ) )
	end

	if IsSwinging() then return end

	-- 2. Добить вражеского крипа. С обученной сетью правила только подводят на расстояние выстрела.
	local kill, soon = FindKillable( enemyCreeps, allyCreeps )
	if Brain ~= nil then
		if U.AttackCooldown( bot ) <= 0 then
			local target = Brain.Choose( bot, enemyCreeps, allyCreeps, S.DenyCreeps )
			if target ~= nil then return Attack( target ) end
		end
		if kill ~= nil and InRange( kill, 50 ) then return end -- сеть решила подождать
	end
	if kill ~= nil then
		if InRange( kill, 50 ) then return Attack( kill ) end
		return MoveTo( U.Towards( here, kill:GetLocation(), 200 ) )
	end

	-- 3. Добить своего, чтобы враг не получил золото. Чужой крип важнее.
	if Brain == nil and S.DenyCreeps and soon == nil then
		local deny = FindKillable( allyCreeps, enemyCreeps )
		if deny ~= nil and U.HP( deny ) < 0.5 and InRange( deny, 50 ) then return Attack( deny ) end
	end

	-- 4. Выстрелить по герою, если добивать пока нечего и крипы нас не накажут.
	if S.HarassHeroes and soon == nil then
		local near = 0
		for _, creep in ipairs( enemyCreeps ) do
			if GetUnitToUnitDistance( bot, creep ) < 500 then near = near + 1 end
		end
		for _, hero in ipairs( heroes ) do
			if near < 2 and U.CanAttack( hero ) and InRange( hero ) then return Attack( hero ) end
		end
	end

	-- 5. Позиция: подойти к почти добитому крипу или встать позади своих.
	if soon ~= nil and not InRange( soon ) then
		return MoveTo( U.Towards( here, soon:GetLocation(), 150 ) )
	end
	if soon == nil or #allyCreeps == 0 then
		local lane = bot:GetAssignedLane()
		MoveTo( GetLaneFrontLocation( GetTeam(), lane, -( bot:GetAttackRange() - 50 ) ) )
	end
end
