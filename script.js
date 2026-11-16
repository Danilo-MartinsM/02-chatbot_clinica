// ============================================================
// script.js — o "cérebro" do painel
// Tudo que fizer a página reagir (cliques, envio, listas) vai morar aqui.
// Para ver o resultado: abra o index.html no navegador, aperte F12
// e clique na aba "Console".
// ============================================================

// TODO 1 (você): mostre no console a mensagem "Painel carregado".
// Dica: em Python seria print(...). Em JS é outra palavra.
console.log("Painel carregado")

// TODO 2 (você): crie duas variáveis:
//   - o nome da atendente logada: "Juliana"
//   - a quantidade de conversas na lista: 5
// Pense: qual delas muda enquanto o painel está aberto? Use const ou let.
// Depois mostre no console: "Juliana tem 5 conversas" usando as variáveis
// (não escreva o texto inteiro à mão).
const atendente_loagado = "Danilo"
let quantidade_conversas = 5
console.log(`${atendente_loagado} tem ${quantidade_conversas} conversas`)

// TODO 3 (você): crie uma função chamada classificarEspera que recebe
// os minutos de espera e devolve:
//   - "espera longa"  se for mais de 10 minutos
//   - "espera normal" nos outros casos
// Teste no console com 12 e com 3.
function classificarEspera(tempo_espera) {
    if (tempo_espera > 10) {
        return "Espera longa"
    }
    else {
        return "Espera normal"
    }
}

console.log(classificarEspera(12))