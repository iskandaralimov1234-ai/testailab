-- Вторая обученная сеть: движение в дуэли на миде.
-- Отвечает, что делать сейчас: 0 назад, 1 стоять, 2 вперёд, 3 бить героя, 4 шрапнель, 5 ульта, 6 бить башню.
-- Сеть бывает двух видов, вид узнаём по числу входов в duel_weights.lua:
--   27: старая, учёба в train/duel.js, башню не бьёт и к ней не подходит;
--   35: правила мида 1 на 1, учёба в train/mid_fast.py, видит башни, счёт смертей и время.
-- Входы должны совпадать с функцией sense в этих файлах.
local U = require( GetScriptDirectory() .. "/util" )
local W = require( GetScriptDirectory() .. "/duel_weights" )

local D = {}
local I, H, M, w = W.inputs, W.hidden, W.modes, W.weights
D.Towers = I == 35 -- сеть сама решает, когда подойти к башне и бить её
local MATCH, TOWER_RANGE = 600, 700

local function clamp( v, lo, hi ) return math.max( lo, math.min( hi, v ) ) end

function D.Forward( f )
	local h = {}
	for a = 1, H do
		local p = ( a - 1 ) * ( I + 1 )
		local s = w[p + I + 1]
		for k = 1, I do s = s + w[p + k] * f[k] end
		h[a] = U.Squash( s )
	end
	local best, top = 0, -math.huge
	for m = 1, M do
		-- Недоступное выбрать нельзя: его вход ( 21 шрапнель, 22 ульта, 23 башня ) равен нулю.
		if m <= 4 or f[16 + m] > 0 then
			local p = ( I + 1 ) * H + ( m - 1 ) * ( H + 1 )
			local s = w[p + H + 1]
			for a = 1, H do s = s + w[p + a] * h[a] end
			if s > top then best, top = m - 1, s end
		end
	end
	return best
end

-- Насколько точка дальше от нашей базы, чем бот: больше нуля, если впереди.
local function Ahead( bot, location )
	return U.Distance( location, U.Fountain() ) - U.Distance( bot:GetLocation(), U.Fountain() )
end

-- Своя шрапнель: места и время, чтобы знать, стоит ли под ней враг.
-- Список лежит в bot, потому что бросает её и файл способностей.
-- Сколько ещё секунд точка будет под нашей шрапнелью.
local function Covered( bot, location )
	local left, zones = 0, bot.shrapnelZones or {}
	for i = #zones, 1, -1 do
		local zone = zones[i]
		if GameTime() >= zone.to then table.remove( zones, i )
		elseif U.Distance( location, zone.location ) < zone.radius then left = math.max( left, zone.to - GameTime() ) end
	end
	return left
end

local function Charges( ability )
	return math.max( 1, math.min( 3, ability:GetCurrentCharges() or 1 ) )
end

-- Применить выбранную сетью способность. Возвращает true, если приказ отдан.
function D.Cast( bot, mode, foe )
	if not U.CanCast( foe ) then return false end
	if mode == 5 then
		local ability = bot:GetAbilityByName( "sniper_assassinate" )
		if ability == nil or not ability:IsFullyCastable() then return false end
		bot:Action_UseAbilityOnEntity( ability, foe )
		return true
	end
	local ability = bot:GetAbilityByName( "sniper_shrapnel" )
	if ability == nil or not ability:IsFullyCastable() then return false end
	local location = foe:GetExtrapolatedLocation( ability:GetCastPoint() + 1.0 )
	bot:Action_UseAbilityOnLocation( ability, location )
	U.RememberShrapnel( bot, ability, location )
	return true
end

-- Первая башня мида. Чужую в тумане игра не показывает, поэтому помним, сколько здоровья видели в последний раз.
-- Пока башню ни разу не видели, считаем её целой.
local towerSeen = {}
local function TowerHealth( team )
	local tower = U.MidTower( team )
	if tower == nil then return 0 end
	if tower:CanBeSeen() then towerSeen[team] = tower:IsAlive() and U.HP( tower ) or 0 end
	return towerSeen[team] or 1
end

-- Чужая башня, которую можно бить прямо сейчас, не сходя с места. Под глифом она неуязвима.
function D.Tower( bot )
	local tower = U.MidTower( GetOpposingTeam() )
	if U.CanAttack( tower ) and GetUnitToUnitDistance( bot, tower ) <= bot:GetAttackRange() then return tower end
end

-- list: все крипы, которых видит команда; если игра такого списка не даёт, считаем тех, кто рядом с ботом.
local function CreepsNear( tower, list, near )
	local count = 0
	if tower ~= nil then
		for _, creep in ipairs( list ~= nil and GetUnitList( list ) or near ) do
			if U.IsValid( creep ) and GetUnitToUnitDistance( creep, tower ) < TOWER_RANGE then count = count + 1 end
		end
	end
	return math.min( 5, count ) / 5
end

-- Входы 28-35: только у сети, которая играет по правилам мида 1 на 1.
local rival = nil -- кого видели на миде последним, его смерти и считаем
local function SenseMatch( bot, foe, f, enemyCreeps, allyCreeps )
	if foe ~= nil then rival = foe:GetPlayerID() end
	local theirs, ours = GetOpposingTeam(), GetTeam()
	f[28] = f[23]
	f[23] = D.Tower( bot ) ~= nil and 1 or 0
	f[29], f[30] = TowerHealth( theirs ), TowerHealth( ours )
	-- В учёбе бой кончается на второй смерти, поэтому больше одной сеть не знает.
	f[31] = rival ~= nil and math.min( 1, GetHeroDeaths( rival ) ) or 0
	f[32] = math.min( 1, GetHeroDeaths( bot:GetPlayerID() ) )
	f[33] = clamp( DotaTime() / MATCH, 0, 1 )
	f[34] = CreepsNear( U.MidTower( theirs ), UNIT_LIST_ALLIED_CREEPS, allyCreeps )
	f[35] = CreepsNear( U.MidTower( ours ), UNIT_LIST_ENEMY_CREEPS, enemyCreeps )
end

function D.Sense( bot, enemyCreeps, allyCreeps )
	local foe = U.Heroes( bot, 1599, true )[1]
	local damage = bot:GetAttackDamage()
	local close, reach = 0, 1
	for _, creep in ipairs( enemyCreeps ) do
		local distance = GetUnitToUnitDistance( bot, creep )
		if distance < 500 then close = close + 1 end
		if creep:GetHealth() < damage * 2 then reach = math.min( reach, ( distance - bot:GetAttackRange() ) / 1000 ) end
	end

	-- Передний свой крип. Если своих нет, считаем, что линия далеко позади.
	local front = nil
	for _, creep in ipairs( allyCreeps ) do
		local ahead = Ahead( bot, creep:GetLocation() )
		if front == nil or ahead > front then front = ahead end
	end
	if front == nil then
		front = clamp( Ahead( bot, GetLaneFrontLocation( GetTeam(), bot:GetAssignedLane(), 0 ) ), -2000, 2000 )
	end

	local theirs = ( bot:GetNearbyTowers( 1599, true ) or {} )[1]
	local ours = ( bot:GetNearbyTowers( 1599, false ) or {} )[1]
	local f = { U.HP( bot ), 1, 0, 1.6, -1, -1, 2, 2 }
	if foe ~= nil then
		local distance = GetUnitToUnitDistance( bot, foe )
		local hit = math.max( 1, foe:GetActualIncomingDamage( damage, DAMAGE_TYPE_PHYSICAL ) )
		local hurt = math.max( 1, bot:GetActualIncomingDamage( foe:GetAttackDamage(), DAMAGE_TYPE_PHYSICAL ) )
		f = {
			U.HP( bot ), U.HP( foe ), 1, distance / 1000,
			( bot:GetAttackRange() - distance ) / 1000, ( foe:GetAttackRange() - distance ) / 1000,
			math.min( 2, foe:GetHealth() / hit / 10 ), math.min( 2, bot:GetHealth() / hurt / 10 ),
		}
	end
	f[9] = clamp( -front / 1000, -2, 2 )
	f[10] = theirs ~= nil and clamp( GetUnitToUnitDistance( bot, theirs ) / 1000, 0, 1.5 ) or 1.5
	f[11] = ours ~= nil and clamp( GetUnitToUnitDistance( bot, ours ) / 1000, 0, 1.5 ) or 1.5
	f[12] = math.min( 5, close ) / 5
	f[13] = math.min( 5, #allyCreeps ) / 5
	f[14] = math.min( 5, #enemyCreeps ) / 5
	f[15] = clamp( U.AttackCooldown( bot ) / bot:GetSecondsPerAttack(), 0, 1 )
	f[16] = clamp( reach, -1, 1 )
	f[17] = bot:WasRecentlyDamagedByAnyHero( 2.0 ) and 1 or 0
	-- Замедлен ли я, как быстро враг идёт на меня и кто из нас быстрее.
	f[18] = math.min( 1, bot:GetCurrentMovementSpeed() / math.max( 1, bot:GetBaseMovementSpeed() ) )
	f[19], f[20] = 0, 0
	if foe ~= nil then
		local me, his, speed = bot:GetLocation(), foe:GetLocation(), foe:GetVelocity()
		local distance = math.max( 1, U.Distance( me, his ) )
		local closing = ( speed.x * ( me.x - his.x ) + speed.y * ( me.y - his.y ) ) / distance
		f[19] = clamp( closing / 400, -1.5, 1.5 )
		f[20] = clamp( ( foe:GetCurrentMovementSpeed() - bot:GetCurrentMovementSpeed() ) / 100, -1, 1 )
	end

	-- Способности и мана.
	local shrapnel, ult = bot:GetAbilityByName( "sniper_shrapnel" ), bot:GetAbilityByName( "sniper_assassinate" )
	local target = U.CanCast( foe )
	local covered = foe ~= nil and Covered( bot, foe:GetLocation() ) or 0
	f[21], f[22] = 0, 0
	if target and shrapnel ~= nil and shrapnel:IsTrained() and shrapnel:IsFullyCastable()
		and GameTime() - ( bot.lastShrapnel or -100 ) > 1.5 and covered < 2 then f[21] = Charges( shrapnel ) / 3 end
	if target and ult ~= nil and ult:IsTrained() and ult:IsFullyCastable() then f[22] = 1 end
	f[23] = U.Mana( bot )
	f[24] = bot:HasModifier( "modifier_sniper_shrapnel_slow" ) and 1 or 0
	f[25] = math.min( 10, covered ) / 10
	f[26] = 0
	if foe ~= nil and ult ~= nil and ult:IsTrained() then
		local damage = foe:GetActualIncomingDamage( U.UltDamage( ult ), DAMAGE_TYPE_MAGICAL )
		f[26] = math.min( 2, damage / math.max( 1, foe:GetHealth() ) ) / 2
	end
	f[27] = shrapnel ~= nil and shrapnel:GetLevel() / 4 or 0
	if D.Towers then SenseMatch( bot, foe, f, enemyCreeps, allyCreeps ) end
	return f, foe
end

return D
