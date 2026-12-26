-- Способности, прокачка и курьер. Предметы и выкуп использует стандартный ИИ:
-- если функции здесь нет, игра берёт свою.
local S = require( GetScriptDirectory() .. "/settings" )
local U = require( GetScriptDirectory() .. "/util" )

local bot = GetBot()

local SHRAPNEL_RADIUS = 400
local SHRAPNEL_TIME = 10
-- Недавно решала дуэльная сеть: способности по ближнему врагу выбирает она.
local function BrainInCharge()
	return bot.duelTime ~= nil and GameTime() - bot.duelTime < 0.5
end

local lastShrapnel = { time = -100, location = Vector( 0, 0, 0 ) }

local function Ability( name )
	local ability = bot:GetAbilityByName( name )
	if ability ~= nil and ability:IsTrained() and ability:IsFullyCastable() then return ability end
end

local function Retreating()
	return bot:GetActiveMode() == BOT_MODE_RETREAT
end

-- Ульта: добить врага издалека. Рядом с врагом не стоим столбом две секунды.
local function UseAssassinate()
	local ability = Ability( "sniper_assassinate" )
	if ability == nil or #U.Heroes( bot, 550, true ) > 0 then return false end

	local range = ability:GetCastRange()
	local best, bestHealth = nil, math.huge
	for _, hero in ipairs( GetUnitList( UNIT_LIST_ENEMY_HEROES ) ) do
		if U.CanCast( hero ) and GetUnitToUnitDistance( bot, hero ) <= range
			and not ( BrainInCharge() and GetUnitToUnitDistance( bot, hero ) < 1599 ) then
			local delay = ability:GetCastPoint() + GetUnitToUnitDistance( bot, hero ) / 2500
			local health = hero:GetHealth() + hero:GetHealthRegen() * delay
			local damage = hero:GetActualIncomingDamage( U.UltDamage( ability ), DAMAGE_TYPE_MAGICAL )
			local canShoot = GetUnitToUnitDistance( bot, hero ) <= bot:GetAttackRange()
				and hero:GetActualIncomingDamage( bot:GetAttackDamage(), DAMAGE_TYPE_PHYSICAL ) * 2 >= hero:GetHealth()
			if damage >= health and not canShoot and health < bestHealth then
				best, bestHealth = hero, health
			end
		end
	end
	if best == nil then return false end
	bot:Action_UseAbilityOnEntity( ability, best )
	return true
end

local function CastShrapnel( ability, location )
	if GetUnitToLocationDistance( bot, location ) > ability:GetCastRange() then return false end
	-- Второй заряд в то же место почти ничего не даёт.
	if DotaTime() - lastShrapnel.time < SHRAPNEL_TIME
		and U.Distance( location, lastShrapnel.location ) < SHRAPNEL_RADIUS then return false end
	lastShrapnel.time = DotaTime()
	lastShrapnel.location = location
	U.RememberShrapnel( bot, ability, location )
	bot:Action_UseAbilityOnLocation( ability, location )
	return true
end

local function UseShrapnel()
	local ability = Ability( "sniper_shrapnel" )
	if ability == nil or BrainInCharge() or DotaTime() - lastShrapnel.time < 1.5 then return false end

	for _, hero in ipairs( U.Heroes( bot, 1599, true ) ) do
		if U.CanCast( hero ) then
			local distance = GetUnitToUnitDistance( bot, hero )
			local ahead = hero:GetExtrapolatedLocation( ability:GetCastPoint() + 1.0 )
			-- Замедлить погоню.
			if Retreating() and distance < 900 and bot:WasRecentlyDamagedByAnyHero( 3 ) then
				return CastShrapnel( ability, ahead )
			end
			-- Ослабленный враг или драка, в которой мы уже стреляем.
			if not Retreating() and ( U.HP( hero ) < 0.5 or bot:GetAttackTarget() == hero and U.Mana( bot ) > 0.6 ) then
				return CastShrapnel( ability, ahead )
			end
		end
	end

	-- Волна крипов, когда линия закончилась и маны достаточно.
	if not Retreating() and ability:GetLevel() >= 3 and U.Mana( bot ) > 0.6 and DotaTime() > S.LaningEndTime then
		local spot = bot:FindAoELocation( true, false, bot:GetLocation(), 1500, SHRAPNEL_RADIUS, 0, 0 )
		if spot ~= nil and spot.count >= 4 then return CastShrapnel( ability, spot.targetloc ) end
	end
	return false
end

local function UseTakeAim()
	local ability = Ability( "sniper_take_aim" )
	if ability == nil or ability:IsPassive() or Retreating() then return false end
	local target = bot:GetAttackTarget()
	if U.CanAttack( target ) and target:IsHero()
		and GetUnitToUnitDistance( bot, target ) <= bot:GetAttackRange() then
		bot:Action_UseAbility( ability )
		return true
	end
	return false
end

-- Граната с шарда отбрасывает врага, который подошёл вплотную.
local function UseGrenade()
	local ability = Ability( "sniper_concussive_grenade" )
	if ability == nil or ability:IsHidden() then return false end
	local enemy = U.Heroes( bot, 400, true )[1]
	if enemy ~= nil and U.CanCast( enemy ) then
		bot:Action_UseAbilityOnLocation( ability, enemy:GetLocation() )
		return true
	end
	return false
end

function AbilityUsageThink()
	if not bot:IsAlive() or U.IsBusy( bot ) or bot:IsSilenced() or bot:IsStunned()
		or bot:IsHexed() or bot:IsInvisible() then return end
	if UseGrenade() or UseAssassinate() or UseShrapnel() then return end
	UseTakeAim()
end

local nextLevelUp = 0

function AbilityLevelUpThink()
	if bot:GetAbilityPoints() < 1 or GameTime() < nextLevelUp then return end
	nextLevelUp = GameTime() + 0.5

	if bot:GetLevel() >= 10 then
		for slot = 0, 23 do
			local talent = bot:GetAbilityInSlot( slot )
			if talent ~= nil and talent:IsTalent() and talent:CanAbilityBeUpgraded() then
				bot:ActionImmediate_LevelAbility( talent:GetName() )
				return
			end
		end
	end

	local wanted = {}
	for _, name in ipairs( S.Skills ) do
		wanted[name] = ( wanted[name] or 0 ) + 1
		local ability = bot:GetAbilityByName( name )
		if ability ~= nil and ability:GetLevel() < wanted[name] and ability:CanAbilityBeUpgraded() then
			bot:ActionImmediate_LevelAbility( name )
			return
		end
	end
end

local courier = nil
local nextCourier = 0

local function FindCourier()
	for i = 0, 4 do
		local unit = GetCourier( i )
		if unit ~= nil and unit:GetPlayerID() == bot:GetPlayerID() then return unit end
	end
end

function CourierUsageThink()
	if GameTime() < nextCourier then return end
	nextCourier = GameTime() + 1.0

	courier = courier or FindCourier()
	if courier == nil then return end
	bot.sniperCourier = courier

	local state = GetCourierState( courier )
	if state == COURIER_STATE_DEAD then return end

	if U.HP( courier ) < 0.7 and courier:DistanceFromFountain() > 1000 then
		bot:ActionImmediate_Courier( courier, COURIER_ACTION_RETURN_STASH_ITEMS )
		nextCourier = GameTime() + 5
		return
	end

	if not bot:IsAlive() then return end
	local atBase = state == COURIER_STATE_AT_BASE
	local idle = atBase or state == COURIER_STATE_IDLE or state == COURIER_STATE_RETURNING_TO_BASE

	if atBase and bot:GetStashValue() > 0 then
		bot:ActionImmediate_Courier( courier, COURIER_ACTION_TAKE_AND_TRANSFER_ITEMS )
	elseif idle and bot.sniperSecretItem ~= nil and courier:DistanceFromSecretShop() > 0 then
		bot:ActionImmediate_Courier( courier, COURIER_ACTION_SECRET_SHOP )
		nextCourier = GameTime() + 2
	elseif idle and bot.sniperSecretItem == nil and bot:GetCourierValue() > 0 then
		bot:ActionImmediate_Courier( courier, COURIER_ACTION_TRANSFER_ITEMS )
	elseif state == COURIER_STATE_IDLE and bot.sniperSecretItem == nil and courier:DistanceFromFountain() > 800 then
		bot:ActionImmediate_Courier( courier, COURIER_ACTION_RETURN_STASH_ITEMS )
	end
end
