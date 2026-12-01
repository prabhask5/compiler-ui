mod generator;
mod lexer;
mod parser;
mod token;
use crate::common::node::*;

pub fn process_str(source: &str) -> Program {
    let get_char = source.chars().filter(|c| (*c as u32) < 0x80);
    let get_token = generator::generator(|put_token| lexer::lex(get_char, put_token));
    let mut ast = parser::parse(get_token);
    ast.errors.sort();
    ast
}

pub fn process(path: &str) -> Result<Program, Box<dyn std::error::Error>> {
    use std::fs::*;
    use std::io::*;

    let get_char = BufReader::new(File::open(path)?)
        .bytes()
        .map(|c| match c {
            Ok(c) if c < 0x80 => Some(c as char),
            _ => None,
        })
        .take_while(|c| c.is_some())
        .map(|c| c.unwrap());

    let get_token = generator::generator(|put_token| lexer::lex(get_char, put_token));
    let mut ast = parser::parse(get_token);

    ast.errors.sort();

    Ok(ast)
}

// The reference corpus (tests/compiler/pa1-pa3) is run by tests/test_compiler_corpus.py at the
// repository root, against the built compiler.
