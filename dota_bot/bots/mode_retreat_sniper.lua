-- Отступление: мало здоровья, бьёт башня или врагов слишком много.
local S = require( GetScriptDirectory() .. "/settings" )
local U = require( GetScriptDirectory() .. "/util" )

local bot = GetBot()
local healing = false
local nextMove = 0

function GetDesire()
	if not bot:IsAlive() then
		healing = false
		return BOT_MODE_DESIRE_NONE
	end

	local hp = U.HP( bot )
	if hp < S.RetreatHealth then healing = true end
	if hp >= S.ReturnHealth then healing = false end
	if healing then return 0.95 end

	-- Сеть, которая училась бить башню, сама решает, терпеть ли её выстрелы.
	local brave = bot.duelTowers and bot.duelTime ~= nil and GameTime() - bot.duelTime < 0.5
	if not brave and bot:WasRecentlyDamagedByTower( 1.0 ) and hp < 0.8 then return BOT_MODE_DESIRE_VERYHIGH end

	local enemies = #U.Heroes( bot, 1200, true )
	local allies = #U.Heroes( bot, 1200, false )
	if enemies >= allies + 2 and hp < S.OutnumberedHealth then return 0.85 end

	-- На фонтане дожидаемся и маны.
	if bot:DistanceFromFountain() < 600 and DotaTime() > 60 and ( hp < 0.9 or U.Mana( bot ) < 0.7 ) then
		return BOT_MODE_DESIRE_HIGH
	end
	return BOT_MODE_DESIRE_NONE
end

function OnStart()
	nextMove = 0
end

function OnEnd()
end

function Think()
	if not bot:IsAlive() or U.IsBusy( bot ) then return end
	if bot:DistanceFromFountain() < 200 or GameTime() < nextMove then return end
	nextMove = GameTime() + 0.3
	bot:Action_MoveToLocation( U.Fountain() )
end
